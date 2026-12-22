import React, { useState, useEffect, useCallback } from 'react';
import { Box, Button, ButtonGroup, Grid, Text } from '@chakra-ui/react';

/**
 * Numbered move list with replay controls.
 * onView(position | null): position = { board, lastMove } of a past ply, null = live.
 */
export default function MoveList({ moves, sessionToken, onView }) {
  const [ply, setPly] = useState(null); // null = following live
  const shown = ply ?? moves.length;

  const go = useCallback((target) => {
    const p = Math.max(0, Math.min(moves.length, target));
    setPly(p >= moves.length ? null : p);
  }, [moves.length]);

  // New game / reset: back to live
  useEffect(() => {
    if (ply != null && ply >= moves.length) setPly(null);
  }, [moves.length, ply]);

  useEffect(() => {
    if (ply == null) { onView(null); return; }
    let cancelled = false;
    fetch(`/api/game/position?token=${encodeURIComponent(sessionToken)}&ply=${ply}`)
      .then(r => (r.ok ? r.json() : null))
      .then(data => { if (!cancelled && data) onView(data); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [ply, sessionToken, onView]);

  useEffect(() => {
    const onKey = (e) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      if (e.key === 'ArrowLeft') go(shown - 1);
      else if (e.key === 'ArrowRight') go(shown + 1);
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(moves.length);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, shown, moves.length]);

  const pairs = [];
  for (let i = 0; i < moves.length; i += 2) pairs.push(i);

  const moveCell = (i) => (
    i < moves.length ? (
      <Text
        as="button"
        textAlign="left"
        px={1}
        borderRadius="sm"
        bg={shown === i + 1 ? 'blue.600' : 'transparent'}
        _hover={{ bg: shown === i + 1 ? 'blue.600' : 'whiteAlpha.200' }}
        onClick={() => go(i + 1)}
      >
        {moves[i]}
      </Text>
    ) : <span />
  );

  return (
    <Box>
      <Box maxH="120px" overflowY="auto" p={2} bg="whiteAlpha.50" borderRadius="md" fontFamily="mono" fontSize="xs">
        {moves.length === 0 ? (
          <Text color="gray.500">No moves yet</Text>
        ) : (
          <Grid templateColumns="2.5em 1fr 1fr" rowGap="2px">
            {pairs.map(i => (
              <React.Fragment key={i}>
                <Text color="gray.500">{i / 2 + 1}.</Text>
                {moveCell(i)}
                {moveCell(i + 1)}
              </React.Fragment>
            ))}
          </Grid>
        )}
      </Box>
      <ButtonGroup size="xs" isAttached variant="outline" mt={2}>
        <Button onClick={() => go(0)} isDisabled={shown === 0} aria-label="First move">|◀</Button>
        <Button onClick={() => go(shown - 1)} isDisabled={shown === 0} aria-label="Previous move">◀</Button>
        <Button onClick={() => go(shown + 1)} isDisabled={ply == null} aria-label="Next move">▶</Button>
        <Button onClick={() => go(moves.length)} isDisabled={ply == null} aria-label="Last move">▶|</Button>
        <Button
          onClick={() => setPly(null)}
          colorScheme={ply == null ? 'green' : 'orange'}
          variant={ply == null ? 'outline' : 'solid'}
        >
          {ply == null ? 'Live' : `Viewing ${ply}/${moves.length} – back to Live`}
        </Button>
      </ButtonGroup>
    </Box>
  );
}
