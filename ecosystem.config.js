// PM2 守护配置：崩溃自动重启 + 开机自启（pm2 save && pm2 startup）
module.exports = {
  apps: [{
    name: 'study-garden',
    script: 'server.js',
    instances: 1,          // JSON 文件持久化，单实例即可（多实例会抢文件）
    autorestart: true,
    watch: false,
    max_memory_restart: '200M',
    env: {
      PORT: 3000,
      // 数据文件固定放在项目目录，云盘/容器卷挂载到此处即可持久化
      DATA_FILE: 'data.json'
    }
  }]
};
