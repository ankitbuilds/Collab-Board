
export interface Board {
    id: string;
    name: string;
    roomId: string;
    owner: string;
    participants: string[];
    createdAt: string;
    updatedAt?: string;
}

<<<<<<< HEAD
export interface BoardResponse {
    count?: number;
    boards?: Board[];
    board?: Board;
}
=======
export interface BoardResponse{
    count: number;
    boards: Board[];
}

export interface BoardDetailResponse{
    board: Board;
}
>>>>>>> 0b165b5 (add delete functionality)
