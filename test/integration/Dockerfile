# Runs the VS Code integration tests in Linux with a virtual display (Xvfb),
# so no VS Code window opens on the developer's screen. Used by `npm run test:integration`.
FROM node:22-bookworm

RUN apt-get update && apt-get install -y --no-install-recommends \
      xvfb xauth libnss3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libgtk-3-0 \
      libgbm1 libasound2 libxss1 libxkbfile1 libsecret-1-0 libxshmfence1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /work
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .

ENV NSM_IN_CONTAINER=1
CMD ["sh", "-c", "node esbuild.mjs && xvfb-run -a node test/integration/runTest.mjs"]
