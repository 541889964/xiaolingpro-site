# 小灵 Pro 后端（账号 / 设备标识）

零三方依赖，Node 18+ 原生 `http` 实现，本地 JSON 文件存储。

## 已实现接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/auth/register` | 注册：`{name, password}` → `{token, uid, name}` |
| POST | `/api/auth/login` | 登录：`{name, password}` → `{token, uid, name}` |
| GET | `/api/me` | 鉴权：返回当前账号 |
| POST | `/api/device/register` | 注册设备并下发 **10~20 个随机标记**（hex），同时记录机型 / 品牌 / 系统 / 版本等设备信息 |
| GET | `/api/device/markers` | 拉取本账号下各设备的标记 |
| GET | `/api/health` | 健康检查 |

## 设备识别流程

1. 账号登录后，App 拿到 `token`。
2. App 把本机设备信息（deviceId、brand、model、os、sdk、appVer、其他备注）POST 到 `/api/device/register`。
3. 服务端为这台设备生成 10~20 个随机标记并保存；App 本地留一份。
4. 后续请求携带这些标记，服务端据此核对设备身份。

## 本地运行

```bash
cd backend
npm start        # 等价 node server.js
# 端口由环境变量 PORT 指定，缺省 8080
```

## 部署到免费平台（任选其一）

> 代码已就绪，但**上线需要在对应平台登录账号并把仓库关联过去**；这一步需要账号授权，沙箱里没有可用的平台密钥。

### Render（免费 Web Service）
1. 在 Render 新建 Web Service，关联 `541889964/xiaolingpro-site` 仓库。
2. 根目录填 `backend`；构建命令留空；启动命令 `node server.js`。
3. 平台自动注入 `PORT`，无需手动配。

### Railway
1. New Project → Deploy from GitHub repo。
2. Root Directory 选 `backend`；Start Command `node server.js`。

### Fly.io
1. `fly launch`（在 `backend/` 目录），Node 18，启动 `node server.js`。

## 说明

- 免费套餐实例会在空闲后休眠，冷启动有几秒延迟；账号 / 设备记录存在实例本地磁盘，**重新部署会被清掉**。要持久化，把 `data/` 换成平台提供的数据库（Postgres / SQLite 卷），接口层不用改。
- `data/` 已在 `.gitignore` 忽略，不会把个人记录提交到仓库。
- App 侧接入：把 `BASE_URL` 指向部署后的后端地址，再按上表接口请求即可。
