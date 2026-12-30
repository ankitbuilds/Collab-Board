
import { Request, Response } from "express";
import mongoose from "mongoose";
import { randomBytes } from "crypto";
import Board from "../models/Board";
import BoardElement from "../models/BoardElement";
import { AuthRequest } from "../middleware/authMiddleware";
import {getIO} from "../socket";

const findAccessibleBoard = async (roomId: string, userId: string) => {
  const board = await Board.findOne({ roomId });

  if (
    !board ||
    (!board.owner.equals(userId) &&
      !board.participants.some((id) => id.equals(userId)))
  ) {
    return null;
  }

  return board;
};

// POST /api/boards
export const createBoard = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  try {
    const userId = req.userId;
    const { name } = req.body as { name?: string };

    if (!userId) {
      res.status(401).json({ message: "Authentication required" });
      return;
    }

    if (!name?.trim()) {
      res.status(400).json({ message: "Board name is required" });
      return;
    }

    if (name.trim().length > 100) {
      res.status(400).json({
        message: "Board name cannot exceed 100 characters",
      });
      return;
    }

    // Generate an unpredictable room ID.
    const roomId = randomBytes(12).toString("hex");

    const board = await Board.create({
      name: name.trim(),
      roomId,
      owner: new mongoose.Types.ObjectId(userId),
      participants: [new mongoose.Types.ObjectId(userId)],
    });

    res.status(201).json({
      message: "Board created successfully",
      board: {
        id: board._id.toString(),
        name: board.name,
        roomId: board.roomId,
        owner: board.owner.toString(),
        participants: board.participants.map((id) => id.toString()),
        createdAt: board.createdAt,
      },
    });
  } catch (error) {
    console.error("Create board error:", error);
    res.status(500).json({ message: "Failed to create board" });
  }
};

// GET /api/boards
export const getMyBoards = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  try {
    const userId = req.userId;

    if (!userId) {
      res.status(401).json({ message: "Authentication required" });
      return;
    }

    const boards = await Board.find({
      $or: [
        { owner: userId },
        { participants: userId },
      ],
    }).sort({ updatedAt: -1 });

    res.status(200).json({
  count: boards.length,
  boards: boards.map((board) => ({
    id: board._id.toString(),
    name: board.name,
    roomId: board.roomId,
    owner: board.owner.toString(),
    participants: board.participants.map((id) => id.toString()),
    isOwner: board.owner.toString() === userId,
    createdAt: board.createdAt,
    updatedAt: board.updatedAt,
  })),
});
  } catch (error) {
    console.error("Get boards error:", error);
    res.status(500).json({ message: "Failed to fetch boards" });
  }
};

// GET /api/boards/:roomId
export const getBoardByRoomId = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  try {
    const userId = req.userId;
    const { roomId } = req.params;

    if (!userId) {
      res.status(401).json({ message: "Authentication required" });
      return;
    }

    const board = await Board.findOne({ roomId });

    // Avoid revealing board details to unauthorized users.
    if (
      !board ||
      (!board.owner.equals(userId) &&
        !board.participants.some((id) => id.equals(userId)))
    ) {
      res.status(404).json({
        message: "Board not found or you do not have access",
      });
      return;
    }

    res.status(200).json({
      board: {
        id: board._id.toString(),
        name: board.name,
        roomId: board.roomId,
        owner: board.owner.toString(),
        participants: board.participants.map((id) => id.toString()),
        createdAt: board.createdAt,
        updatedAt: board.updatedAt,
      },
    });
  } catch (error) {
    console.error("Get board error:", error);
    res.status(500).json({ message: "Failed to fetch board" });
  }
};

// POST /api/boards/:roomId/join
export const joinBoard = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  try {
    const userId = req.userId;
    const { roomId } = req.params;

    if (!userId) {
      res.status(401).json({ message: "Authentication required" });
      return;
    }

    const board = await Board.findOne({ roomId });

    if (!board) {
      res.status(404).json({ message: "Board not found" });
      return;
    }

    // Add the user only if they are not already a participant.
    await Board.updateOne(
      { _id: board._id },
      { $addToSet: { participants: userId } }
    );

    res.status(200).json({
      message: "Joined board successfully",
      board: {
        id: board._id.toString(),
        name: board.name,
        roomId: board.roomId,
      },
    });
  } catch (error) {
    console.error("Join board error:", error);
    res.status(500).json({ message: "Failed to join board" });
  }
};

// GET /api/boards/:roomId/elements
export const getBoardElements = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  try {
    const userId = req.userId;
    const roomId = req.params.roomId;

    if (!userId) {
      res.status(401).json({ message: "Authentication required" });
      return;
    }

    if (typeof roomId !== "string") {
      res.status(400).json({ message: "Invalid board room ID" });
      return;
    }

    const board = await findAccessibleBoard(roomId, userId);
    if (!board) {
      res.status(404).json({
        message: "Board not found or you do not have access",
      });
      return;
    }

    const elements = await BoardElement.find({ board: board._id }).sort({
      createdAt: 1,
    });

    res.status(200).json({
      elements: elements.map((element) => ({
        id: element._id.toString(),
        type: element.type,
        data: element.data,
        createdBy: element.createdBy.toString(),
      })),
    });
  } catch (error) {
    console.error("Get board elements error:", error);
    res.status(500).json({ message: "Failed to fetch board elements" });
  }
};

// POST /api/boards/:roomId/elements
export const createBoardElement = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  try {
    const userId = req.userId;
    const roomId = req.params.roomId;
    const { type, data } = req.body as {
      type?: "line" | "rectangle" | "circle" | "text";
      data?: Record<string, unknown>;
    };

    if (!userId) {
      res.status(401).json({ message: "Authentication required" });
      return;
    }

    if (typeof roomId !== "string") {
      res.status(400).json({ message: "Invalid board room ID" });
      return;
    }

    const board = await findAccessibleBoard(roomId, userId);
    if (!board) {
      res.status(404).json({
        message: "Board not found or you do not have access",
      });
      return;
    }

    if (!type || !["line", "rectangle", "circle", "text"].includes(type)) {
      res.status(400).json({ message: "Valid element type is required" });
      return;
    }

    if (!data || typeof data !== "object" || Array.isArray(data)) {
      res.status(400).json({ message: "Element data is required" });
      return;
    }

    const element = await BoardElement.create({
      board: board._id,
      type,
      data,
      createdBy: new mongoose.Types.ObjectId(userId),
    });

    res.status(201).json({
      element: {
        id: element._id.toString(),
        type: element.type,
        data: element.data,
        createdBy: element.createdBy.toString(),
      },
    });
  } catch (error) {
    console.error("Create board element error:", error);
    res.status(500).json({ message: "Failed to save board element" });
  }
};

// DELETE /api/boards/:roomId/elements
export const clearBoardElements = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  try {
    const userId = req.userId;
    const roomId = req.params.roomId;

    if (!userId) {
      res.status(401).json({ message: "Authentication required" });
      return;
    }

    if (typeof roomId !== "string") {
      res.status(400).json({ message: "Invalid board room ID" });
      return;
    }

    const board = await findAccessibleBoard(roomId, userId);
    if (!board) {
      res.status(404).json({
        message: "Board not found or you do not have access",
      });
      return;
    }

    const result = await BoardElement.deleteMany({ board: board._id });
    res.status(200).json({
      message: "Board cleared successfully",
      deletedCount: result.deletedCount,
    });
  } catch (error) {
    console.error("Clear board elements error:", error);
    res.status(500).json({ message: "Failed to clear board" });
  }
};

export const deleteBoard = async(
  req: AuthRequest,
  res: Response
): Promise<void> =>{
  try{
    const userId = req.userId;
    const {roomId} = req.params;

    if(!userId){
      res.status(401).json({message: "Authentication required"});
      return;
    }

    const board = await Board.findOne({roomId});

    if(!board){
      res.status(404).json({message: "Boardnot found"});
      return;
    }
    const roomName = `board:${roomId}`;

    getIO().to(roomName).emit("board-deleted", {roomId});

    await BoardElement.deleteMany({board: board._id});

    await Board.deleteOne({_id: board._id});

    const sockets = await getIO().in(roomName).fetchSockets();

    await Promise.all(
      sockets.map((socket)=>socket.leave(roomName))
    );

    res.status(200).json({
      success: true,
      message: "Board permanently deleted",
      roomId,
    });
  }catch(error){
    console.error("Delete board error: ", error);
    res.status(500).json({
      message: "Failed to delete board",
    })
  }
}


// DELETE /api/boards/:roomId/leave
// Remove the current collaborator without deleting the board.
export const leaveBoard = async(
  req: AuthRequest,
  res: Response

): Promise<void> =>{
  try{
    const userId = req.userId;
    const {roomId} = req.params;

    if(!userId){
      res.status(401).json({message:"Authenticate required"});
      return;
    }
    const board = await Board.findOne({roomId});
     if(!board){
      res.status(404).json({message: "Board not found"});
      return;
     }

     if(board.owner.toString() === userId){
      res.status(403).json({
        message: "The board owner cannot leave their own board",
      });
      return;
     }

     const isParticipant = board.participants.some(
      (id)=>id.toString()=== userId
     );
     if(!isParticipant){
      res.status(403).json({
        message: "You are not a collaborator on ths board"
      });
      return;
     }

     await Board.updateOne(
      {_id: board._id},
      {$pull: {participants: new mongoose.Types.ObjectId(userId)}}
     );

     const io = getIO();
     const roomName = `board:${roomId}`;
     const remainingUserIds = new Set<string>();

     const sockets = await io.in(roomName).fetchSockets();

     for(const socket of sockets){
      const socketUserId = (
        socket.data as{userId? : string}
      ).userId;

      if(socketUserId === userId){
        await socket.leave(roomName);
        (socket.data as {boardRoom?: string}).boardRoom = undefined;
      }else if(socketUserId){
        remainingUserIds.add(socketUserId);
      }
     }

     io.to(roomName).emit(
      "presence-updated",
      Array.from(remainingUserIds)
     );
     res.status(200).json({
      success: true,
      message: "left the board successfully",
      roomId,
     });
  }catch(error){
    console.error("Leave board error:", error);
    res.status(500).json({
      messae: "Failed to leave board",
    })
  }
}
