
import dotenv from "dotenv";
dotenv.config();

import http from "http";

import app from "./app";
import connectDB from "./config/db";
import { initializeSocket } from "./socket";

const PORT = Number(process.env.PORT) || 5000;

// Create one HTTP server for both Express and Socket.IO
const httpServer = http.createServer(app);

// Attach Socket.IO to the same HTTP server
initializeSocket(httpServer);

const startServer = async (): Promise<void> => {
  try {
    if (!process.env.JWT_SECRET) {
      throw new Error("JWT_SECRET is missing from environment variables");
    }

    // Connect to MongoDB
    await connectDB();

    // Start HTTP and Socket.IO server
    httpServer.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
      console.log("Socket.IO server initialized successfully");
    });
  } catch (error) {
    console.error("Failed to start server:", error);
    process.exit(1);
  }
};

startServer();
