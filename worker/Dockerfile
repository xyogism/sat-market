# The worker runs its TypeScript directly with `tsx` (no build step),
# which keeps things simple. Only production dependencies are installed.
FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY tsconfig.json ./
COPY src ./src
USER node
CMD ["npm", "start"]
