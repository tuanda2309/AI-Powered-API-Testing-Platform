FROM node:24.15.0-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --no-audit --no-fund
COPY server/ server/
COPY client/ client/
COPY shared/ shared/
COPY playwright-suite/ playwright-suite/
RUN npm run build && mkdir -p data && chown -R node:node data playwright-suite
USER node
EXPOSE 3001
CMD ["npm", "run", "start", "--workspace=server"]
