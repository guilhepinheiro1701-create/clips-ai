#!/usr/bin/env node
// Stands in for an ffmpeg stuck inside a graphics driver: one progress block,
// then silence, and it ignores SIGTERM, as a process in the driver does.
process.on('SIGTERM', () => {});
process.stderr.write('frame=1\nprogress=continue\n');
setInterval(() => {}, 1000);
