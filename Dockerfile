FROM node:24-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787 NIVI_STATE_DIR=/var/lib/nivi
WORKDIR /app
COPY integration/package.json integration/package-lock.json ./integration/
RUN npm ci --prefix integration --omit=dev --no-audit --no-fund && mkdir -p /var/lib/nivi && chown node:node /var/lib/nivi
COPY integration/*.mjs ./integration/
COPY dist/ ./dist/
USER node
EXPOSE 8787
VOLUME ["/var/lib/nivi"]
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/nivi/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "integration/server.mjs"]
