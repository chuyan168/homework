# 零依赖 Node 应用镜像
FROM node:20-alpine

WORKDIR /app

# 只拷运行必需文件（数据文件不进镜像，用卷持久化）
COPY package.json server.js ./
COPY public ./public

# 数据文件所在目录，挂载持久卷到这里
RUN mkdir -p /data
ENV PORT=3000
ENV DATA_FILE=/data/data.json

EXPOSE 3000
CMD ["node", "server.js"]
