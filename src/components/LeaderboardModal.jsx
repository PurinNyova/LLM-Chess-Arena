import React, { useState, useEffect } from 'react';
import {
  Box,
  Button,
  Modal,
  ModalOverlay,
  ModalContent,
  ModalHeader,
  ModalBody,
  ModalCloseButton,
  Tabs,
  TabList,
  Tab,
  TabPanels,
  TabPanel,
  Table,
  Thead,
  Tbody,
  Tr,
  Th,
  Td,
  Text,
  HStack,
  Spinner,
  useClipboard,
  useDisclosure,
} from '@chakra-ui/react';

function GameDetail({ id, onBack }) {
  const [game, setGame] = useState(null);
  const { onCopy, hasCopied, setValue } = useClipboard('');

  useEffect(() => {
    fetch(`/api/games/${encodeURIComponent(id)}`)
      .then(r => r.json())
      .then(g => { setGame(g); setValue(g.pgn || ''); })
      .catch(() => {});
  }, [id, setValue]);

  if (!game) return <Spinner size="sm" />;
  return (
    <Box>
      <HStack mb={2} justify="space-between">
        <Button size="xs" variant="ghost" onClick={onBack}>← Back</Button>
        <Button size="xs" colorScheme="blue" onClick={onCopy}>{hasCopied ? 'Copied' : 'Copy PGN'}</Button>
      </HStack>
      <Text fontSize="sm" mb={1}>{game.white} vs {game.black} — {game.resultToken}</Text>
      <Text fontSize="xs" color="gray.400" mb={2}>{game.result} · {new Date(game.date).toLocaleString()}</Text>
      <Box p={2} bg="whiteAlpha.100" borderRadius="md" fontFamily="mono" fontSize="xs" whiteSpace="pre-wrap" maxH="300px" overflowY="auto">
        {game.pgn || '(no moves)'}
      </Box>
    </Box>
  );
}

export default function LeaderboardModal() {
  const { isOpen, onOpen, onClose } = useDisclosure();
  const [leaderboard, setLeaderboard] = useState(null);
  const [games, setGames] = useState(null);
  const [selected, setSelected] = useState(null);

  useEffect(() => {
    if (!isOpen) return;
    setSelected(null);
    fetch('/api/leaderboard').then(r => r.json()).then(d => setLeaderboard(d.leaderboard)).catch(() => setLeaderboard([]));
    fetch('/api/games?limit=50').then(r => r.json()).then(d => setGames(d.games)).catch(() => setGames([]));
  }, [isOpen]);

  return (
    <>
      <Button size="xs" variant="outline" onClick={onOpen}>🏆 Leaderboard</Button>
      <Modal isOpen={isOpen} onClose={onClose} size="2xl" scrollBehavior="inside">
        <ModalOverlay />
        <ModalContent bg="gray.800">
          <ModalHeader>Arena</ModalHeader>
          <ModalCloseButton />
          <ModalBody pb={6}>
            <Tabs size="sm" variant="soft-rounded">
              <TabList>
                <Tab>Leaderboard</Tab>
                <Tab>Recent games</Tab>
              </TabList>
              <TabPanels>
                <TabPanel px={0}>
                  {!leaderboard ? <Spinner size="sm" /> : leaderboard.length === 0 ? (
                    <Text fontSize="sm" color="gray.400">No rated games yet.</Text>
                  ) : (
                    <Table size="sm">
                      <Thead><Tr><Th>#</Th><Th>Model</Th><Th isNumeric>Elo</Th><Th isNumeric>Games</Th><Th isNumeric>W</Th><Th isNumeric>D</Th><Th isNumeric>L</Th></Tr></Thead>
                      <Tbody>
                        {leaderboard.map((p, i) => (
                          <Tr key={p.model}>
                            <Td>{i + 1}</Td><Td>{p.model}</Td><Td isNumeric>{p.rating}</Td><Td isNumeric>{p.games}</Td>
                            <Td isNumeric>{p.wins}</Td><Td isNumeric>{p.draws}</Td><Td isNumeric>{p.losses}</Td>
                          </Tr>
                        ))}
                      </Tbody>
                    </Table>
                  )}
                </TabPanel>
                <TabPanel px={0}>
                  {selected ? <GameDetail id={selected} onBack={() => setSelected(null)} /> : !games ? <Spinner size="sm" /> : games.length === 0 ? (
                    <Text fontSize="sm" color="gray.400">No games yet.</Text>
                  ) : (
                    <Table size="sm">
                      <Thead><Tr><Th>Date</Th><Th>White</Th><Th>Black</Th><Th>Result</Th></Tr></Thead>
                      <Tbody>
                        {games.map(g => (
                          <Tr key={g.id} cursor="pointer" _hover={{ bg: 'whiteAlpha.100' }} onClick={() => setSelected(g.id)}>
                            <Td>{new Date(g.date).toLocaleDateString()}</Td><Td>{g.white}</Td><Td>{g.black}</Td><Td>{g.resultToken}</Td>
                          </Tr>
                        ))}
                      </Tbody>
                    </Table>
                  )}
                </TabPanel>
              </TabPanels>
            </Tabs>
          </ModalBody>
        </ModalContent>
      </Modal>
    </>
  );
}
