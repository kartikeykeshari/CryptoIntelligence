// export function getClientOrigins(): string[] {
//   const configured = (process.env.CLIENT_URL ?? 'http://localhost:5173').split(',').map(value => value.trim()).filter(Boolean);
//   const origins = new Set(configured);
//   for (const value of configured) {
//     try {
//       const url = new URL(value);
//       if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
//         url.hostname = url.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
//         origins.add(url.origin);
//       }
//     } catch { /* An invalid configured origin will simply fail CORS matching. */ }
//   }
//   return [...origins];
// }

export function getClientOrigins(): string[] {
    return (
        process.env.CLIENT_URL || 'http://localhost:5173'
    )
        .split(',')
        .map(origin => origin.trim())
        .filter(Boolean);
}
