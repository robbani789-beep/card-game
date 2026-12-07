FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
COPY shared/package.json shared/package.json
COPY server/package.json server/package.json
COPY client/package.json client/package.json
RUN npm install
COPY . .
RUN npm run build
EXPOSE 3001
CMD ["npm","run","start","-w","server"]
