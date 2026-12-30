import {Router} from "express";
import {protect} from "../middleware/authMiddleware";
import {
    createBoard,
    getMyBoards,
    getBoardElements,
    createBoardElement,
    clearBoardElements,
    getBoardByRoomId,
    joinBoard,
    deleteBoard,
    leaveBoard,
} from "../controllers/boardController";

const router = Router();

router.use(protect);

router.post("/",createBoard);
router.get("/", getMyBoards);

router.get("/:roomId/elements", getBoardElements);
router.post("/:roomId/elements", createBoardElement);
router.delete("/:roomId/elements", clearBoardElements);

router.post("/:roomId/join", joinBoard);

router.delete("/:roomId/leave", leaveBoard);
router.delete("/:roomId", deleteBoard);
router.get("/:roomId", getBoardByRoomId);
router.get("/:roomId/elements", getBoardElements);
router.post("/:roomId/elements", createBoardElement);
router.delete("/:roomId/elements", clearBoardElements);
router.post("/:roomId/join", joinBoard);

export default router;