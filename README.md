# IDCai Tokyo speedtest

IDCai（数据中心人工智能）东京同机测速站点，已上线：<https://speed.idcai.net/>

香港繁體中文版：<https://speed.idcai.net/hk/>

英文版：<https://speed.idcai.net/en/>（页面右上角可在简/繁/EN 之间切换）

公开主机名只有 `speed.idcai.net`。前端是纯静态 HTML/CSS/JS，后端是仅依赖 Python 3 标准库的 HTTP 服务。

## 目录

- `index.html`、`css/`、`js/`、`assets/`：静态前端与测速逻辑
- `hk/index.html`、`hk/js/`：香港繁體中文版前端，共用根目录的 `css/` 与 `assets/`
- `en/index.html`、`en/js/`：英文版前端，共用根目录的 `css/` 与 `assets/`
- `backend/server.py`：后端服务（与线上 `/usr/local/bin/speed-idcai-backend.py` 相同），监听 `127.0.0.1:18921`
- `deploy/speed-idcai.service`：systemd 单元示例
- `deploy/nginx-speed.idcai.net.conf`：Nginx 反代与静态站点示例

## 本地运行

后端（只监听本机回环地址）：

```bash
python3 backend/server.py
```

前端页面请求的是同源 `/api/…`。单独用静态服务器打开页面时，接口不会自动转到后端。可以先起一个静态服务查看界面：

```bash
python3 -m http.server 8080
```

完整本地测速需要再加一层反向代理：静态文件由该代理提供，并把 `/api/` 转到 `127.0.0.1:18921`。可参考 `deploy/nginx-speed.idcai.net.conf`。

## API

接口都以 `/api/` 为前缀，响应禁用缓存（`Cache-Control: no-store, no-cache`）：

- `GET /api/health` — 健康检查：`{"ok":true,"service":"idcai-speed"}`
- `GET /api/ip` — 访客公网 IP（优先 `X-Real-IP`，否则取 `X-Forwarded-For` 最后一个地址），以及可选的 ISP/ASN（Team Cymru）。本节点 `node_ipv6` 为 `false`。
- `GET /api/ping` — 极小 JSON（`{"t":<服务器毫秒时间戳>}`），用于测量 RTT 与抖动
- `GET /api/download?bytes=N` — 流式返回精确 `N` 字节随机数据（单次上限 128 MiB）；缺少或非法 `bytes` 时返回 400
- `POST /api/upload` — 流式读取并丢弃请求体（单次上限 256 MiB），返回已接收字节数
- `GET /api/traceroute` — 仅从本东京节点追踪到访客公网 IP，不接受自定义目标；同一 IP 约 20 秒冷却

## 部署

本仓库不包含 TLS 证书，也不会改动运行中的 Nginx 或 systemd。上线时由运维自行：

1. 将静态文件同步到站点根目录（线上为 `/var/www/speed.idcai.net`）
2. 将 `backend/server.py` 安装为 `/usr/local/bin/speed-idcai-backend.py`（权限 `0755`）
3. 参考 `deploy/` 中的示例启用 systemd 与 Nginx，再签发 HTTPS 证书
