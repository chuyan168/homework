#!/usr/bin/env bash
# 一键部署到你的云服务器（在你自己电脑上运行，需要 ssh/rsync 可用）
# 用法：
#   1) 修改下面三行
#   2) chmod +x deploy.sh
#   3) ./deploy.sh
set -e

SERVER="1.2.3.4"          # 服务器公网 IP
USER="root"               # SSH 用户名（腾讯云轻量默认 root 或 ubuntu）
REMOTE_DIR="/opt/study-garden"

echo "==> 同步代码到 $USER@$SERVER:$REMOTE_DIR"
rsync -az --delete \
  --exclude 'node_modules' --exclude 'data.json' --exclude 'data.json.bak' --exclude '.git' --exclude '.workbuddy' \
  ./ "$USER@$SERVER:$REMOTE_DIR/"

echo "==> 远端安装 PM2 并启动/重启"
ssh "$USER@$SERVER" bash -c "'
  cd $REMOTE_DIR
  command -v pm2 >/dev/null 2>&1 || npm i -g pm2
  pm2 startOrRestart ecosystem.config.js
  pm2 save
'"
echo "==> 完成。手机浏览器访问 http://$SERVER:3000 或你的域名"
