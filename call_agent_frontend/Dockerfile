# Use official Node.js LTS image
FROM node:20-alpine

ARG NEXT_PUBLIC_CALL_API_URL=http://127.0.0.1:8000
ENV NEXT_PUBLIC_CALL_API_URL=${NEXT_PUBLIC_CALL_API_URL}

# Set working directory
WORKDIR /app

# Copy package.json and package-lock.json first (for caching)
COPY package.json package-lock.json ./

# Install dependencies
RUN npm ci

ARG NEXT_PUBLIC_LOCAL_CRM=false
ENV NEXT_PUBLIC_LOCAL_CRM=${NEXT_PUBLIC_LOCAL_CRM}
ENV NEXT_TELEMETRY_DISABLED=1

# Copy the rest of the project
COPY . .

# Build the Next.js project
RUN npm run build

# Expose the port the app runs on
EXPOSE 3000

# Start the Next.js server
CMD ["npm", "start"]
