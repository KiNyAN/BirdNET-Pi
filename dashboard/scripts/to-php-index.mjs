// Caddy's php_fastcgi never serves a directory's index.html: its try_files
// cleans "/dashboard/" to "/dashboard" (a directory, so no match) and falls
// back to the site's index.php. Shipping the page as index.php makes
// "/dashboard/" resolve via "{path}/index.php" instead. The file holds no PHP
// code, so PHP simply outputs the HTML.
import { renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const out = fileURLToPath(new URL('../../homepage/dashboard/', import.meta.url));
renameSync(`${out}index.html`, `${out}index.php`);
console.log('renamed index.html -> index.php');
