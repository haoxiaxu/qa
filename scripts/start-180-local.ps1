# 本地启动 1.8.0 后端（V0 基线环境）
#
# 约束（与发布流程对齐）：
#   1) 绝不连接 innovation_achievement_prod_20260825，任何读写都不做；
#   2) 数据面切到 innovation_achievement_test（与 8861 同一份库，保证两版可比）；
#   3) Redis 用 db13，避开 8861 的缓存键；
#   4) 关掉活动推送补偿定时任务，避免本地实例向真实用户推消息。
#
# 用法：pwsh scripts/start-180-local.ps1 [-Port 8666] [-RedisDb 13]
param(
  [int]$Port = 8666,
  [string]$RedisDb = '13',
  [string]$ContextPath = '/api',
  [string]$DbUrl = 'jdbc:mysql://192.168.100.63:30306/innovation_achievement_test?useUnicode=true&characterEncoding=utf-8&useSSL=false&allowPublicKeyRetrieval=true&nullCatalogMeansCurrent=true&useInformationSchema=true&serverTimezone=Asia/Shanghai'
)

$env:JAVA_HOME = 'D:\Java\jdk-1.8'
$jar = 'D:\KEC1.8.2\1.8.0\backen\innoachieve-core\target\innoachieve-core-1.8.0.jar'

if (-not (Test-Path $jar)) {
  throw "1.8.0 的 jar 不存在：$jar（先用 IDEA 自带 Maven 打包：mvn -DskipTests package）"
}
if ($DbUrl -match 'prod_20260825') {
  throw "拒绝启动：DbUrl 指向 prod 库（$DbUrl）。V0 只允许连 test 库。"
}

Write-Output "[start-180] jar=$jar"
Write-Output "[start-180] port=$Port redisDb=$RedisDb contextPath=$ContextPath db=innovation_achievement_test"

# 为什么加 /api 前缀：前端 dev proxy 只做转发不 rewrite（config/vite/proxy/index.ts），
# 线上靠 nginx strip 掉 /api；本地没有 nginx，就让后端自己带上前缀，前端与 API 用例都不必改路径。
& "$env:JAVA_HOME\bin\java.exe" -jar $jar `
  --spring.profiles.active=dev `
  "--spring.datasource.url=$DbUrl" `
  "--spring.redis.database=$RedisDb" `
  "--server.port=$Port" `
  "--server.servlet.context-path=$ContextPath" `
  "--activity.push.dispatch-initial-delay-millis=86400000" `
  "--activity.push.dispatch-fixed-delay-millis=86400000"
