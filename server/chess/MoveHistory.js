/**
 * Tracks move history and produces PGN-formatted output.
 */
export class MoveHistory {
  constructor(startFullmove = 1, blackStarts = false) {
    this.moves = [];
    this.startFullmove = startFullmove;
    this.blackStarts = blackStarts;
  }

  addMove(notation) {
    this.moves.push(notation);
  }

  getMoveCount() {
    return this.moves.length;
  }

  /** Fullmove number of the next move to be played */
  fullmoveNumber() {
    return this.startFullmove + Math.floor((this.moves.length + (this.blackStarts ? 1 : 0)) / 2);
  }

  /** Movetext only (no headers / result) — this is what the LLM sees */
  toPGN() {
    if (this.moves.length === 0) return '';
    const offset = this.blackStarts ? 1 : 0;
    let sb = '';
    for (let i = 0; i < this.moves.length; i++) {
      const ply = i + offset;
      const num = this.startFullmove + Math.floor(ply / 2);
      if (i > 0) sb += ' ';
      if (ply % 2 === 0) sb += `${num}. `;
      else if (i === 0) sb += `${num}... `;
      sb += this.moves[i];
    }
    return sb;
  }

  /** Full PGN for export: tag pairs, blank line, movetext ending in the result token */
  toFullPGN(headers, resultToken) {
    const tags = Object.entries(headers)
      .map(([k, v]) => `[${k} "${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`)
      .join('\n');
    const movetext = this.toPGN();
    return `${tags}\n\n${movetext ? `${movetext} ${resultToken}` : resultToken}\n`;
  }

  getLastMove() {
    if (this.moves.length === 0) return null;
    return this.moves[this.moves.length - 1];
  }
}
