// Windows can assign an ephemeral port (for example 6000) which Chromium
// refuses to navigate to. Bind fixtures in a browser-safe range instead.
async function listenForBrowser(server) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const port = 20000 + Math.floor(Math.random() * 30000);
    try {
      await new Promise((resolve, reject) => {
        const onError = error => { server.off('listening', onListening); reject(error); };
        const onListening = () => { server.off('error', onError); resolve(); };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(port, '127.0.0.1');
      });
      return server;
    } catch (error) {
      if (error.code !== 'EADDRINUSE' || attempt === 19) throw error;
    }
  }
}
module.exports = { listenForBrowser };
