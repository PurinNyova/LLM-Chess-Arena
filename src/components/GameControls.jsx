import React, { useCallback, useState } from 'react';
import {
  Box,
  Button,
  HStack,
  Text,
  Badge,
  useToast,
  useDisclosure,
} from '@chakra-ui/react';
import { DownloadIcon } from '@chakra-ui/icons';
import StartControls from './StartControls';

export default function GameControls({
  turn,
  moveCount,
  result,
  whiteModel,
  blackModel,
  connected,
  gameActive,
  pgn,
  fen,
  onStartGame,
  onResetGame,
  onStopGame,
  humanSide,
  isHumanTurn,
  onResign,
  onOfferDraw,
  onTakeback,
}) {
  const toast = useToast();
  const { isOpen, onOpen, onClose } = useDisclosure();
  const [busy, setBusy] = useState(null); // action in flight

  const runAction = async (name, fn, onOk) => {
    setBusy(name);
    try {
      const data = await fn();
      if (onOk) onOk(data);
    } catch (err) {
      toast({ title: err.message, status: 'error', duration: 3000 });
    } finally {
      setBusy(null);
    }
  };

  const handleReset = async () => {
    await onResetGame();
    toast({ title: 'Game reset', status: 'info', duration: 2000 });
  };

  const moveNumber = Math.floor(moveCount / 2) + 1;

  /** Download the server-built PGN (headers + movetext + result) as a .pgn file. */
  const exportPGN = useCallback(() => {
    const now = new Date();
    const dateStr = `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}.${String(now.getDate()).padStart(2, '0')}`;

    // Download as file
    const blob = new Blob([pgn], { type: 'application/x-chess-pgn' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(whiteModel || 'White').replace(/[^a-zA-Z0-9-_.]/g, '_')}_vs_${(blackModel || 'Black').replace(/[^a-zA-Z0-9-_.]/g, '_')}_${dateStr.replace(/\./g, '-')}.pgn`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    toast({ title: 'PGN exported', status: 'success', duration: 2000 });
  }, [pgn, whiteModel, blackModel, toast]);

  const copyText = async (text, label) => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: `${label} copied`, status: 'success', duration: 2000 });
    } catch {
      toast({ title: `Could not copy ${label}`, status: 'error', duration: 2000 });
    }
  };

  return (
    <Box>
      {/* Status bar */}
      <HStack justify="space-between" mb={3} wrap="wrap" gap={2}>
        <HStack spacing={2}>
          <Badge colorScheme={connected ? 'green' : 'red'} variant="subtle">
            {connected ? 'Connected' : 'Disconnected'}
          </Badge>
          {gameActive && !result && (
            <Badge colorScheme={turn === 'WHITE' ? 'yellow' : 'gray'} fontSize="sm">
              {turn === 'WHITE' ? '♔' : '♚'} {turn === 'WHITE' ? 'White' : 'Black'} to move
            </Badge>
          )}
          {result && (
            <Badge colorScheme="green" fontSize="sm">
              {result}
            </Badge>
          )}
        </HStack>

        <HStack spacing={2}>
          {moveCount > 0 && (
            <Text fontSize="xs" color="gray.400">
              Move {moveNumber} · {moveCount} half-moves
            </Text>
          )}
        </HStack>
      </HStack>

      {/* Player info */}
      {(whiteModel || blackModel) && (
        <HStack justify="space-between" mb={3} fontSize="xs" color="gray.400">
          <Text>♔ {whiteModel || '—'}</Text>
          <Text>vs</Text>
          <Text>♚ {blackModel || '—'}</Text>
        </HStack>
      )}

      {/* Action buttons */}
      <HStack spacing={2}>
        <Button
          colorScheme="green"
          size="sm"
          onClick={onOpen}
          isDisabled={gameActive && !result}
        >
          {result ? 'New Game' : 'Start Game'}
        </Button>
        {gameActive && !result && (
          <Button
            colorScheme="red"
            size="sm"
            onClick={async () => {
              await onStopGame();
              toast({ title: 'Game stopped', status: 'warning', duration: 2000 });
            }}
          >
            Stop Game
          </Button>
        )}
        {humanSide && gameActive && !result && (
          <>
            <Button
              size="sm"
              variant="outline"
              isDisabled={!isHumanTurn || moveCount < 2}
              isLoading={busy === 'takeback'}
              onClick={() => runAction('takeback', onTakeback)}
            >
              Takeback
            </Button>
            <Button
              size="sm"
              variant="outline"
              isDisabled={!isHumanTurn}
              isLoading={busy === 'draw'}
              onClick={() => runAction('draw', onOfferDraw, (d) => toast({
                title: d.accept ? 'Draw accepted' : 'Draw declined',
                description: d.dialogue || undefined,
                status: d.accept ? 'success' : 'info',
                duration: 4000,
              }))}
            >
              Offer Draw
            </Button>
            <Button
              size="sm"
              colorScheme="orange"
              variant="outline"
              isLoading={busy === 'resign'}
              onClick={() => window.confirm('Resign this game?') && runAction('resign', onResign)}
            >
              Resign
            </Button>
          </>
        )}
        <Button
          colorScheme="red"
          variant="outline"
          size="sm"
          onClick={handleReset}
          isDisabled={!gameActive && !result}
        >
          Reset
        </Button>
        {result && pgn && (
          <Button
            colorScheme="blue"
            size="sm"
            leftIcon={<DownloadIcon />}
            onClick={exportPGN}
          >
            Export PGN
          </Button>
        )}
        {pgn && (
          <Button size="sm" variant="outline" onClick={() => copyText(pgn, 'PGN')}>
            Copy PGN
          </Button>
        )}
        {fen && (
          <Button size="sm" variant="outline" onClick={() => copyText(fen, 'FEN')}>
            Copy FEN
          </Button>
        )}
      </HStack>

      {/* PGN display */}
      {pgn && (
        <Box mt={3} p={2} bg="whiteAlpha.50" borderRadius="md" maxH="80px" overflowY="auto">
          <Text fontSize="2xs" color="gray.500" mb={1} fontWeight="bold">PGN</Text>
          <Text fontSize="xs" fontFamily="mono" color="gray.300" whiteSpace="pre-wrap">
            {pgn}
          </Text>
        </Box>
      )}

      {/* Settings Modal */}
      <StartControls isOpen={isOpen} onClose={onClose} onStartGame={onStartGame} />
    </Box>
  );
}
