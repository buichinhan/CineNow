const assert = require('node:assert/strict');
const express = require('express');
const Movie = require('./models/Movie');
const movieRoutes = require('./routes/movieRoutes');

const fixtures = [
  { title: 'Current uppercase', status: 'NOW_SHOWING' },
  { title: 'Current legacy', status: 'now_showing' },
  { title: 'Upcoming uppercase', status: 'COMING_SOON' },
  { title: 'Upcoming legacy', status: 'upcoming' },
];

const originalFind = Movie.find;
Movie.find = (query) => ({
  sort: async () => fixtures.filter((movie) => {
    const statuses = query.status?.$in;
    return !statuses || statuses.includes(movie.status);
  }),
});

const app = express();
app.use('/api/movies', movieRoutes);

async function run() {
  const server = app.listen(0, '127.0.0.1');

  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.once('listening', resolve);
    });

    const baseUrl = `http://127.0.0.1:${server.address().port}/api/movies`;

    const currentResponse = await fetch(
      `${baseUrl}?status=NOW_SHOWING`
    );
    const currentData = await currentResponse.json();
    assert.equal(currentResponse.status, 200);
    assert.deepEqual(
      currentData.data.map((movie) => movie.status),
      ['NOW_SHOWING', 'now_showing']
    );

    const upcomingResponse = await fetch(
      `${baseUrl}?status=COMING_SOON`
    );
    const upcomingData = await upcomingResponse.json();
    assert.equal(upcomingResponse.status, 200);
    assert.deepEqual(
      upcomingData.data.map((movie) => movie.status),
      ['COMING_SOON', 'upcoming']
    );

    console.log('MOVIE CATALOG STATUS TESTS: PASS');
  } finally {
    Movie.find = originalFind;
    await new Promise((resolve) => server.close(resolve));
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
