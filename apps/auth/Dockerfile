FROM python:3.13-alpine AS theme
WORKDIR /theme
COPY keycloak/build.py ./build.py
COPY keycloak/src ./src
RUN python build.py /3t-ledger-theme.jar

FROM node:26-bookworm-slim AS build
WORKDIR /app

RUN npm install --global pnpm@11
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN PORT=3005 pnpm build --mode production --no-env && pnpm prune --prod

FROM node:26-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3005
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules ./node_modules
COPY --from=theme /3t-ledger-theme.jar /app/keycloak/3t-ledger-theme.jar
USER node
EXPOSE 3005
CMD ["node", "dist/server.js"]
