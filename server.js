const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

const PORT = process.env.PORT || 3000;

app.use(express.static("public"));

app.get("/health", (req, res) => {
  res.status(200).send("OK");
});

const columns = {
  B: [1, 15],
  I: [16, 30],
  N: [31, 45],
  G: [46, 60],
  O: [61, 75]
};

let state = {
  gameNumber: 1,
  players: [],
  calledNumbers: [],
  callPool: buildCallPool(),
  currentCall: "Not Started",
  gameStarted: false,
  gameLocked: false,
  winnerHistory: [],
  message: "Create players, randomize cards, then start the game."
};

function buildCallPool() {
  const pool = [];

  for (let i = 1; i <= 75; i++) {
    pool.push(i);
  }

  return pool;
}

function getRandomNumbers(min, max, count) {
  const numbers = [];

  while (numbers.length < count) {
    const randomNumber =
      Math.floor(Math.random() * (max - min + 1)) + min;

    if (!numbers.includes(randomNumber)) {
      numbers.push(randomNumber);
    }
  }

  return numbers;
}

function generateCard() {
  const card = [];
  const letters = ["B", "I", "N", "G", "O"];

  const columnNumbers = letters.map(letter => {
    const [min, max] = columns[letter];
    return getRandomNumbers(min, max, 5);
  });

  for (let row = 0; row < 5; row++) {
    const rowValues = [];

    for (let col = 0; col < 5; col++) {
      if (row === 2 && col === 2) {
        rowValues.push({
          value: "FREE",
          marked: true
        });
      } else {
        rowValues.push({
          value: columnNumbers[col][row],
          marked: false
        });
      }
    }

    card.push(rowValues);
  }

  return card;
}

function getLetterForNumber(number) {
  if (number <= 15) return "B";
  if (number <= 30) return "I";
  if (number <= 45) return "N";
  if (number <= 60) return "G";
  return "O";
}

function checkWinner(card) {
  // Rows
  for (let row = 0; row < 5; row++) {
    if (card[row].every(cell => cell.marked)) {
      return true;
    }
  }

  // Columns
  for (let col = 0; col < 5; col++) {
    let columnWin = true;

    for (let row = 0; row < 5; row++) {
      if (!card[row][col].marked) {
        columnWin = false;
        break;
      }
    }

    if (columnWin) {
      return true;
    }
  }

  // Diagonals
  const diagonalOne = [0, 1, 2, 3, 4].every(
    index => card[index][index].marked
  );

  const diagonalTwo = [0, 1, 2, 3, 4].every(
    index => card[index][4 - index].marked
  );

  return diagonalOne || diagonalTwo;
}

function broadcastState() {
  io.emit("stateUpdated", state);
}

io.on("connection", socket => {
  console.log("User connected");

  socket.emit("stateUpdated", state);

  socket.on("addPlayer", playerName => {
    if (state.gameStarted) return;

    const cleanName = String(playerName || "").trim();

    if (!cleanName) return;

    state.players.push({
      id: crypto.randomUUID(),
      name: cleanName,
      card: generateCard(),
      isWinner: false
    });

    state.message = `${cleanName} joined the game.`;

    broadcastState();
  });

  socket.on("removePlayer", playerId => {
    if (state.gameStarted) return;

    state.players = state.players.filter(
      player => player.id !== playerId
    );

    state.message = "Player removed.";

    broadcastState();
  });

  socket.on("randomizeCard", playerId => {
    if (state.gameStarted || state.gameLocked) return;

    const player = state.players.find(
      player => player.id === playerId
    );

    if (!player) return;

    player.card = generateCard();
    player.isWinner = false;

    state.message = `${player.name}'s card was randomized.`;

    broadcastState();
  });

  socket.on("createNewGame", () => {
    state.gameNumber++;
    state.calledNumbers = [];
    state.callPool = buildCallPool();
    state.currentCall = "Not Started";
    state.gameStarted = false;
    state.gameLocked = false;

    state.players = state.players.map(player => ({
      ...player,
      card: generateCard(),
      isWinner: false
    }));

    state.message =
      `Game ${state.gameNumber} created. ` +
      `Players can randomize cards before starting.`;

    broadcastState();
  });

  socket.on("startGame", () => {
    if (state.players.length === 0) return;

    state.gameStarted = true;
    state.gameLocked = false;
    state.currentCall = "Ready";

    state.message =
      `Game ${state.gameNumber} started. ` +
      `Cards are now locked.`;

    broadcastState();
  });

  socket.on("callNumber", () => {
    if (!state.gameStarted || state.gameLocked) return;

    if (state.callPool.length === 0) {
      state.currentCall = "Done";
      state.message = "All numbers have been called.";

      broadcastState();
      return;
    }

    const randomIndex = Math.floor(
      Math.random() * state.callPool.length
    );

    const number = state.callPool.splice(randomIndex, 1)[0];

    const callText =
      `${getLetterForNumber(number)}-${number}`;

    state.calledNumbers.push(callText);
    state.currentCall = callText;

    // Auto mark numbers
    state.players.forEach(player => {
      player.card.forEach(row => {
        row.forEach(cell => {
          if (cell.value === number) {
            cell.marked = true;
          }
        });
      });
    });

    const winners = state.players.filter(player =>
      checkWinner(player.card)
    );

    if (winners.length > 0) {
      state.gameLocked = true;

      winners.forEach(winner => {
        winner.isWinner = true;
      });

      const winnerNames = winners
        .map(winner => winner.name)
        .join(", ");

      const calledText =
        `after ${state.calledNumbers.length} calls`;

      state.message =
        `BINGO! Winner(s): ${winnerNames} ${calledText}. ` +
        `Create a new game to continue.`;

      state.winnerHistory.unshift(
        `Game ${state.gameNumber}: ${winnerNames} ${calledText}`
      );
    } else {
      state.message = "";
    }

    broadcastState();
  });

  socket.on("disconnect", () => {
    console.log("User disconnected");
  });
});

server.listen(PORT, () => {
  console.log(`Bingo game running on port ${PORT}`);
});