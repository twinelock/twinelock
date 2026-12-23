// Real GPU by default (fast, true frame rates); SOFT=1 falls back to software rendering.
export const GPU = process.env.SOFT ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'];
if (process.env.CRASHDIR) GPU.push('--enable-logging=stderr', '--v=0', '--enable-crash-reporter', '--crash-dumps-dir=' + process.env.CRASHDIR);
