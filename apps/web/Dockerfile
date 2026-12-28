# Build from the repo root: docker build -f apps/web/Dockerfile .
FROM node:22-slim
WORKDIR /app
COPY . .
RUN npm ci --include=dev
# The browser uses this address, and Next.js fixes it at build time.
ARG NEXT_PUBLIC_SERVER_URL=http://localhost:4000
ENV NEXT_PUBLIC_SERVER_URL=$NEXT_PUBLIC_SERVER_URL NEXT_TELEMETRY_DISABLED=1
RUN npm run build -w apps/web
EXPOSE 3000
CMD ["npm", "exec", "-w", "apps/web", "--", "next", "start", "-p", "3000"]
