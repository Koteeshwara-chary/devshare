const http = require('http');

const server = http.createServer((req, res) => {
  res.writeHead(200, {
    'content-type': 'text/html'
  });

  res.end(`
    <!DOCTYPE html>
    <html>
      <head>
        <title>DevShare Test</title>
      </head>

      <body>
        <h1>Hello from the Developer!</h1>
        <p>
          This page is running on localhost:3000.
        </p>
      </body>
    </html>
  `);
});

server.listen(3000, () => {
  console.log(
    'Test application running on http://localhost:3000'
  );
});