
import { Server } from "socket.io";
import type { Server as HttpServer } from "http";
import jwt, { JwtPayload } from "jsonwebtoken";

let io: Server | null = null;

interface AuthenticatedSocketData {
  userId?: string;
}

export const initializeSocket = (httpServer: HttpServer): Server => {
  // Allowed frontend origins
  const allowedOrigins = (
    process.env.CLIENT_URL ||
    "http://localhost:5173,https://collab-board-gold.vercel.app"
  )
    .split(",")
    .map((url) => url.trim().replace(/\/$/, ""))
    .filter(Boolean);

  // Initialize Socket.IO
  io = new Server(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (!origin) {
          callback(null, true);
          return;
        }

        const normalizedOrigin = origin.replace(/\/$/, "");

        const isLocalhost =
          normalizedOrigin.startsWith("http://localhost:") ||
          normalizedOrigin.startsWith("http://127.0.0.1:") ||
          normalizedOrigin.startsWith("http://[::1]:");

        if (
          allowedOrigins.includes(normalizedOrigin) ||
          isLocalhost
        ) {
          callback(null, true);
          return;
        }

        callback(new Error("Not allowed by Socket.IO CORS"));
      },
      methods: ["GET", "POST"],
      credentials: true,
    },
  });

  // Authenticate incoming socket connections using JWT
  io.use((socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      const secret = process.env.JWT_SECRET;

      if (!secret) {
        return next(
          new Error("Authentication configuration error")
        );
      }

      if (typeof token !== "string" || !token.trim()) {
        return next(new Error("Authentication required"));
      }

      const jwtToken = token.startsWith("Bearer ")
        ? token.slice(7)
        : token;

      const decoded = jwt.verify(jwtToken, secret);

      if (
        typeof decoded === "string" ||
        typeof (decoded as JwtPayload).userId !== "string"
      ) {
        return next(new Error("Invalid token"));
      }

      const userId = (decoded as JwtPayload).userId;

      (socket.data as AuthenticatedSocketData).userId = userId;

      next();
    } catch (error) {
      console.error("Socket authentication failed:", error);
      next(new Error("Invalid or expired token"));
    }
  });

  // Runs only after successful authentication
  io.on("connection", (socket) => {
    console.log(
      "Socket connected:",
      socket.id,
      "User:",
      socket.data.userId
    );

    socket.on("disconnect", (reason) => {
      console.log(
        "Socket disconnected:",
        socket.id,
        "Reason:",
        reason
      );
    });
  });

  console.log("Socket.IO initialized");

  return io;
};

// Access Socket.IO instance from other files
export const getIO = (): Server => {
  if (!io) {
    throw new Error("Socket.IO has not been initialized");
  }

  return io;
};
