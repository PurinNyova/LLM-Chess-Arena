/** Score keys for the two series players; same model names get (A)/(B) suffixes. */
export function seriesKeys(whiteModel, blackModel) {
  return whiteModel === blackModel ? [`${whiteModel} (A)`, `${blackModel} (B)`] : [whiteModel, blackModel];
}

/** Adds one game's points to score. whiteKey/blackKey are the keys of who played each colour. */
export function addResult(score, whiteKey, blackKey, resultToken) {
  const pts = { '1-0': [1, 0], '0-1': [0, 1], '1/2-1/2': [0.5, 0.5] }[resultToken] || [0, 0];
  return { ...score, [whiteKey]: score[whiteKey] + pts[0], [blackKey]: score[blackKey] + pts[1] };
}

export function swapColors(config) {
  return {
    ...config,
    whiteApiUrl: config.blackApiUrl, whiteApiKey: config.blackApiKey, whiteModel: config.blackModel,
    blackApiUrl: config.whiteApiUrl, blackApiKey: config.whiteApiKey, blackModel: config.whiteModel,
  };
}

/** Series state: player A starts as White and colours alternate every game. */
export function createSeries(config, total) {
  const keys = seriesKeys(config.whiteModel, config.blackModel);
  return {
    total,
    current: 1,
    cancelled: false,
    score: { [keys[0]]: 0, [keys[1]]: 0 },
    /** Records the finished game and returns the next game's config, or null when the series is over. */
    finish(resultToken) {
      const [w, b] = this.current % 2 ? keys : [keys[1], keys[0]];
      this.score = addResult(this.score, w, b, resultToken);
      if (this.cancelled || this.current >= total) return null;
      this.current++;
      return this.current % 2 ? config : swapColors(config);
    },
    info() {
      return { current: this.current, total, score: this.score };
    },
  };
}
