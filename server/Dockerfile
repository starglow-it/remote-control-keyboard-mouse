FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json ./server/package.json
COPY controller-app/package.json ./controller-app/package.json
COPY target-app/package.json ./target-app/package.json
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY shared ./shared
COPY scripts ./scripts
COPY server/src ./server/src
RUN npm run build --workspace server

FROM node:22-alpine
WORKDIR /app
COPY --from=build /app/server/dist ./dist
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080
USER node
EXPOSE 8080
CMD ["node", "dist/index.js"]
