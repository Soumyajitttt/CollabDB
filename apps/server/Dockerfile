# Build from the repo root: docker build -f apps/server/Dockerfile .
FROM node:22-slim
WORKDIR /app
COPY . .
# tsx and patch-package are dev dependencies, and both are needed to run.
RUN npm ci --include=dev
USER node
EXPOSE 4000
CMD ["npm", "run", "start", "-w", "apps/server"]
