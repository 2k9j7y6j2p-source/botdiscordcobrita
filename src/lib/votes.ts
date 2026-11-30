export interface VoteTotals {
  likes: number;
  dislikes: number;
}

/** Percentagens inteiras que somam sempre 100 (ou 0 / 0 sem votos). */
export function votePercentages({ likes, dislikes }: VoteTotals): { likes: number; dislikes: number } {
  const total = likes + dislikes;
  if (total <= 0) return { likes: 0, dislikes: 0 };
  const likePct = Math.round((likes / total) * 100);
  return { likes: likePct, dislikes: 100 - likePct };
}
