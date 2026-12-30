
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import api from "../services/api";
import type { Board, BoardResponse } from "../types/board";

type DashboardBoard = Board & {
  isOwner?: boolean;
};

type DashboardBoardResponse = Omit<BoardResponse, "boards"> & {
  boards: DashboardBoard[];
};

export default function Dashboard() {
  const [boards, setBoards] = useState<DashboardBoard[]>([]);
  const [boardName, setBoardName] = useState("");
  const [roomId, setRoomId] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const navigate = useNavigate();

  const loadBoards = useCallback(async () => {
    try {
      setError("");
      const response = await api.get<DashboardBoardResponse>("/boards");
      setBoards(response.data.boards ?? []);
    } catch {
      setError("Unable to load boards. Please log in again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBoards();
  }, [loadBoards]);

  const openBoard = (id: string) => {
    navigate(`/board/${encodeURIComponent(id)}`);
  };

  const createBoard = async () => {
    if (!boardName.trim()) {
      setError("Enter a board name.");
      return;
    }

    setSubmitting(true);
    setError("");

    try {
      const response = await api.post<{ board: Board }>("/boards", {
        name: boardName.trim(),
      });

      const newBoard: DashboardBoard = {
        ...response.data.board,
        isOwner: true,
      };

      setBoards((current) => [newBoard, ...current]);
      setBoardName("");
      openBoard(newBoard.roomId);
    } catch {
      setError("Could not create board. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const joinBoard = async () => {
    const id = roomId.trim();

    if (!id) {
      setError("Enter a room ID.");
      return;
    }

    setSubmitting(true);
    setError("");

    try {
      await api.post(`/boards/${encodeURIComponent(id)}/join`);
      openBoard(id);
    } catch {
      setError("Could not join board. Check the room ID and your access.");
    } finally {
      setSubmitting(false);
    }
  };

  // Permanently delete a board as its owner.
  const deleteBoard = async (board: DashboardBoard) => {
    const confirmed = window.confirm(
      `Permanently delete "${board.name}" and all its drawings? This cannot be undone.`
    );

    if (!confirmed) return;

    try {
      setError("");

      await api.delete(
        `/boards/${encodeURIComponent(board.roomId)}`
      );

      setBoards((current) =>
        current.filter((item) => item.roomId !== board.roomId)
      );
    } catch (error: any) {
      setError(
        error.response?.data?.message || "Unable to delete board."
      );
    }
  };

  // Leave a shared board without deleting it.
  const leaveBoard = async (board: DashboardBoard) => {
    const confirmed = window.confirm(
      `Leave "${board.name}"? It will disappear from your dashboard, but other collaborators will keep the board.`
    );

    if (!confirmed) return;

    try {
      setError("");

      await api.delete(
        `/boards/${encodeURIComponent(board.roomId)}/leave`
      );

      setBoards((current) =>
        current.filter((item) => item.roomId !== board.roomId)
      );
    } catch (error: any) {
      setError(
        error.response?.data?.message || "Unable to leave board."
      );
    }
  };

  const logout = () => {
    localStorage.removeItem("token");
    navigate("/login", { replace: true });
  };

  return (
    <main>
      <header>
        <h1>CollabBoard</h1>
        <button type="button" onClick={logout}>
          Logout
        </button>
      </header>

      {error && <p role="alert">{error}</p>}

      <section>
        <h2>Create a board</h2>

        <input
          value={boardName}
          onChange={(event) => setBoardName(event.target.value)}
          placeholder="Sprint planning"
          maxLength={100}
          aria-label="Board name"
        />

        <button
          type="button"
          onClick={createBoard}
          disabled={submitting}
        >
          {submitting ? "Please wait..." : "Create Board"}
        </button>
      </section>

      <section>
        <h2>Join a board</h2>

        <input
          value={roomId}
          onChange={(event) => setRoomId(event.target.value)}
          placeholder="Enter room ID"
          aria-label="Room ID"
        />

        <button
          type="button"
          onClick={joinBoard}
          disabled={submitting}
        >
          {submitting ? "Please wait..." : "Join Board"}
        </button>
      </section>

      <section>
        <h2>Your boards</h2>

        {loading ? (
          <p>Loading boards...</p>
        ) : boards.length === 0 ? (
          <p>No boards yet. Create your first board!</p>
        ) : (
          <ul>
            {boards.map((board) => (
              <li key={board.roomId}>
                <strong>{board.name}</strong>

                <p>Room ID: {board.roomId}</p>
                <p>{board.isOwner ? "Owner" : "Collaborator"}</p>

                <button
                  type="button"
                  onClick={() => openBoard(board.roomId)}
                >
                  Open Board
                </button>

                {board.isOwner ? (
                  <button
                    type="button"
                    onClick={() => void deleteBoard(board)}
                  >
                    Delete Board
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void leaveBoard(board)}
                  >
                    Leave Board
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
