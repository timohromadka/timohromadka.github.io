# timohromadka.github.io

Small browser tools, served by GitHub Pages at https://timohromadka.github.io. The portfolio itself is at https://timohromadka.com.

| path | what |
|---|---|
| `/chess_tournament/` | chess tournament manager |
| `/3-style/` | 3-style commutator finder and trainer (source of the finder: `3-style-solver/commutator-finder`) |
| `/wordle/` | Wordlab: Wordle player with an analysis mode, running fully in the browser |
| `/portfolio/…` | redirects from the old GitHub Pages portfolio |

Everything is static; there is no build step. To try it locally: `python3 -m http.server` and open http://localhost:8000.

`wordle/data/words.json` holds the word lists, the 3D layout and the opening scores, exported from the Python version of Wordlab.
