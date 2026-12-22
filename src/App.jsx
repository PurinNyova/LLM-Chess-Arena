import React, { useState } from 'react';
import { Box, Grid, GridItem, Heading, HStack, IconButton, Text, useColorModeValue } from '@chakra-ui/react';
import { RepeatIcon } from '@chakra-ui/icons';
import EvalBar from './components/EvalBar';
import MoveList from './components/MoveList';
import LeaderboardModal from './components/LeaderboardModal';
import Chessboard from './components/Chessboard';
import ChatLog from './components/ChatLog';
import GameControls from './components/GameControls';
import CapturedPieces, { materialValue } from './components/CapturedPieces';
import ChessClock from './components/ChessClock';
import { useGameStream } from './hooks/useGameStream';

export default function App() {
  const {
    board, turn, pgn, fen, moveCount, result,
    whiteModel, blackModel, lastMove,
    chatLog, connected, gameActive, captured, clock, humanSide,
    evaluation, moves, series,
    startGame, resetGame, stopGame, submitMove,
    resignGame, offerDraw, takeback,
    sessionToken,
  } = useGameStream();
  const [viewed, setViewed] = useState(null); // past position being replayed, null = live

  const bgColor = useColorModeValue('gray.100', 'gray.900');

  const isHumanTurn = humanSide && turn === humanSide && gameActive && !result && !viewed;
  const [manualFlip, setManualFlip] = useState(false);
  const flipped = (humanSide === 'BLACK') !== manualFlip;
  const whiteMat = materialValue(captured.white); // value of black pieces captured by white
  const blackMat = materialValue(captured.black); // value of white pieces captured by black
  const whiteAdvantage = whiteMat - blackMat;

  // White pieces taken (Black's haul) sit on Black's side of the board, and vice versa
  const blackHaul = (
    <CapturedPieces side="white" pieces={captured.black} advantage={whiteAdvantage < 0 ? -whiteAdvantage : 0} />
  );
  const whiteHaul = (
    <CapturedPieces side="black" pieces={captured.white} advantage={whiteAdvantage > 0 ? whiteAdvantage : 0} />
  );

  return (
    <Box bg={bgColor} minH="100vh" p={4}>
      {/* Title */}
      <HStack justify="center" mb={4} spacing={3}>
        <Heading size="md" color="gray.300">
          ♟ LLM Chess Arena
        </Heading>
        <LeaderboardModal />
      </HStack>

      {/* Main layout: board left, chat right */}
      <Grid
        templateColumns={{ base: '1fr', lg: '1fr 1fr' }}
        gap={6}
        maxW="1400px"
        mx="auto"
      >
        {/* Left: Board + Controls */}
        <GridItem>
          <Box mb={4}>
            <GameControls
              turn={turn}
              moveCount={moveCount}
              result={result}
              whiteModel={whiteModel}
              blackModel={blackModel}
              connected={connected}
              gameActive={gameActive}
              pgn={pgn}
              fen={fen}
              onStartGame={startGame}
              onResetGame={resetGame}
              onStopGame={stopGame}
              humanSide={humanSide}
              isHumanTurn={isHumanTurn}
              onResign={resignGame}
              onOfferDraw={offerDraw}
              onTakeback={takeback}
            />
          </Box>
          <Box display="flex" flexDirection="column" alignItems="center">
            {/* Chess Clock */}
            {clock && (
              <Box mb={2} w="100%" maxW="576px">
                <ChessClock clock={clock} turn={turn} gameActive={gameActive} result={result} />
              </Box>
            )}
            {/* Captured pieces of the side at the top of the board */}
            <Box w="100%" maxW="576px" px={1} mb={1} display="flex" alignItems="center">
              <Box flex="1">{flipped ? whiteHaul : blackHaul}</Box>
              <IconButton
                size="xs"
                variant="ghost"
                aria-label="Flip board"
                title="Flip board"
                icon={<RepeatIcon />}
                onClick={() => setManualFlip(f => !f)}
              />
            </Box>
            <HStack align="stretch" spacing={2}>
              <EvalBar evaluation={viewed ? null : evaluation} flipped={flipped} />
              <Chessboard
                board={viewed ? viewed.board : board}
                lastMove={viewed ? viewed.lastMove : lastMove}
                isHumanTurn={isHumanTurn}
                humanColor={humanSide}
                onSubmitMove={submitMove}
                flipped={flipped}
                sessionToken={sessionToken}
              />
            </HStack>
            {/* Captured pieces of the side at the bottom of the board */}
            <Box w="100%" maxW="576px" px={1} mt={1}>
              {flipped ? blackHaul : whiteHaul}
            </Box>
            {series && (
              <Text w="100%" maxW="576px" mt={2} fontSize="xs" color="gray.400">
                Series game {series.current}/{series.total} · {Object.entries(series.score).map(([m, s]) => `${m}: ${s}`).join(' – ')}
              </Text>
            )}
            <Box w="100%" maxW="576px" mt={2}>
              <MoveList moves={moves} sessionToken={sessionToken} onView={setViewed} />
            </Box>
          </Box>
        </GridItem>

        {/* Right: Chat log */}
        <GridItem h={{ base: '400px', lg: '700px' }}>
          <ChatLog chatLog={chatLog} />
        </GridItem>
      </Grid>
    </Box>
  );
}
