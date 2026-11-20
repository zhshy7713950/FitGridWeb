# 月频估值去重修复：主分支合并及VPS部署

完成时间：2026-10-29 21:13（Asia/Shanghai）。

## 版本与工作流

- 修复提交：`c49f026b9b54ad313dab0af6fc46b452ab2f0edf`。
- 主分支合并提交：`0750e49ae9c6aa9d272d843307908d2be574623f`。
- `origin/main`与本地主分支一致，工作区干净。合并结果的文件树与已经验证的修复版本完全相同。
- 主分支push自动触发[Server image工作流40877630148](https://github.com/zhshy7713950/FitGridWeb/actions/runs/40877630148)，verify和image均成功。verify耗时3分9秒，image耗时2分55秒；完整测试、类型、静态、生产构建、镜像发布及运行工具检查均通过。

## 部署

- VPS：`50.114.5.253`。
- 沿用现有`/opt/fitgridweb/ops/install-production.sh --upgrade`，交互指定完整提交SHA；沿用已有域名、端口、数据库、秘密和管理员。
- 旧镜像：`ghcr.io/zhshy7713950/fitgridweb:sha-c1ed92a4714a2ecd60f0816054d7bd6f6aa708f4`。
- 已运行镜像：`ghcr.io/zhshy7713950/fitgridweb:sha-0750e49ae9c6aa9d272d843307908d2be574623f`。
- 实际镜像摘要：`sha256:2f7794952ed8c74319b33eee6977e16c2ba4e83be1e1f6c1e0b592dcdddcb760`。
- Prisma检查4项迁移，没有待执行迁移。应用和数据库容器均healthy；nginx配置检查通过。
- `fitgridweb.service`、`nginx.service`、`fitgridweb-price-alerts.timer`、`fitgridweb-maintenance.path`均active。
- 升级前本机加密快照：`/var/lib/fitgridweb/backups/fitgridweb-preupgrade-0750e49-20261029T125816Z.dump.enc`，附SHA256校验和及元数据。已解密比较原转储，并通过`pg_restore --list`核验。生产数据没有下载到本机；这不是异机备份。
- 旧SSH复用连接失去响应，独立连接确认尚无升级进程且旧应用健康后，关闭该连接，再通过带保活的新连接完成升级；没有重复执行升级。

## 上线验证

- 回环`http://127.0.0.1:3300/fitgrid/api/v1/health`及公网`https://evoxt.9900102.xyz/fitgrid/api/v1/health`均返回`{"status":"ok","database":"ok"}`。
- 登录页HTTP200。现有浏览器会话保留；上证红利估值页加载价格3.42、PE9.60、PB0.87。
- 研究系列升级前后均11个，原始研究观测升级前后均26,975条。
- 部署容器内使用真实Repository读取：上证红利PE5295行（含无效/缺失）、上证红利PB261个月、S&P500 PE382个月、恒生PE641个月；月频没有重复月份。
- 部署容器内使用内存记录运行去重回归，没有写生产数据库：9月10、10月27日20、10月29日30，返回9月10与10月29日30两个样本；P30=16、P70=24，当前分位因有效参考样本不足为空。
- VPS根盘20G，使用57%，可用约8.2G。

## 额外检查

按运维手册探测的`https://evoxt.9900102.xyz:30127/s`返回HTTP404，该检查未通过。该监听属于`/etc/nginx/conf.d/subscribe.conf`中的独立订阅服务；本次没有修改该服务，也未测得其升级前响应，不能据此断言404是本次升级引起或此前就存在。

本次修复月频跨次刷新计数，没有修改免费上游来源及更新失败问题；原有日期与来源提示继续保留。
