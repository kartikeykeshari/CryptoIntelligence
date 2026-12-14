// import { defineConfig } from 'vite';
// import react from '@vitejs/plugin-react';
// export default defineConfig({ plugins: [react()], server: { port: 5173 } });


// import { defineConfig } from 'vite';
// import react from '@vitejs/plugin-react';

// export default defineConfig({
//     plugins: [react()],
//     server: {
//         host: '0.0.0.0',
//         port: 5173,
//         strictPort: true
//     }
// });

import { createLogger, defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const logger = createLogger();
const logError = logger.error.bind(logger);
logger.error = (message, options) => {
    const error = options?.error;
    if (message.includes('ws proxy socket error:') && error && 'code' in error && error.code === 'ECONNRESET') {
        logger.info('Socket.IO client connection reset', { timestamp: true });
        return;
    }
    logError(message, options);
};

export default defineConfig({
    customLogger: logger,
    plugins: [react()],

    server: {
        host: '0.0.0.0',
        port: 5173,
        strictPort: true,

        allowedHosts: [
            '5744fhdt-5173.inc1.devtunnels.ms'
        ],

        proxy: {
            '/api': {
                target: 'http://127.0.0.1:5000',
                changeOrigin: true
            },

            '/socket.io': {
                target: 'http://127.0.0.1:5000',
                changeOrigin: true,
                ws: true
            }
        }
    }
});
