FROM node:20-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server ./server
COPY dist ./dist
COPY client/src/core ./client/src/core
COPY ["bim tc/cong_trinh_mau.ifc", "./bim tc/cong_trinh_mau.ifc"]
COPY ["bim tc/data/don_gia.json", "./bim tc/data/don_gia.json"]

ENV NODE_ENV=production
ENV CLOUD_MODE=1
ENV PORT=3000

EXPOSE 3000

CMD ["node", "server/index.js"]
