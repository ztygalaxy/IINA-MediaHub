function episodeParts(f) {
  const parsed = /^S(\d+)E(\d+)$/i.exec(f.episode || '');
  const number = f.episodeNumber ?? (parsed ? Number(parsed[2]) : null);
  return { number, season: f.seasonNumber ?? (parsed ? Number(parsed[1]) : number === null ? null : 1) };
}
