import React from 'react';
import { Box, Text, Tooltip } from '@chakra-ui/react';

/** White's share of the bar (0..100) and a label, from a White-perspective eval. */
function describe({ cp, mate }) {
  if (mate != null) {
    return { pct: mate > 0 ? 100 : 0, label: `${mate > 0 ? '' : '-'}M${Math.abs(mate)}` };
  }
  const pawns = Math.max(-10, Math.min(10, cp / 100));
  if (Math.abs(cp) >= 100000) return { pct: cp > 0 ? 100 : 0, label: cp > 0 ? '1-0' : '0-1' };
  return { pct: 50 + pawns * 5, label: `${cp >= 0 ? '+' : ''}${(cp / 100).toFixed(1)}` };
}

/** Vertical evaluation bar. White fills from the bottom (top when flipped). */
export default function EvalBar({ evaluation, flipped }) {
  const { pct, label } = evaluation ? describe(evaluation) : { pct: 50, label: '0.0' };
  const whiteAhead = pct >= 50;

  return (
    <Tooltip label={evaluation ? `Depth ${evaluation.depth}${evaluation.bestMove ? ` · best ${evaluation.bestMove}` : ''}` : 'No evaluation'}>
      <Box
        position="relative"
        w="24px"
        alignSelf="stretch"
        bg="#403d39"
        borderRadius="4px"
        overflow="hidden"
        display="flex"
        flexDirection={flipped ? 'column' : 'column-reverse'}
        aria-label={`Evaluation ${label}`}
      >
        <Box bg="#f0f0f0" h={`${pct}%`} transition="height 0.4s ease" />
        <Text
          position="absolute"
          left={0}
          right={0}
          textAlign="center"
          fontSize="9px"
          fontWeight="bold"
          color={whiteAhead ? '#403d39' : '#f0f0f0'}
          {...((whiteAhead !== flipped) ? { bottom: '2px' } : { top: '2px' })}
        >
          {label}
        </Text>
      </Box>
    </Tooltip>
  );
}
