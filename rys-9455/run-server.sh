#!/bin/bash
# flotilla ui from the goal-column-first checkout, isolated HOME/config, Boat answered by the local stand-in.
export HOME=/home/user/proof/home
export FLOTILLA_CONFIG=$HOME/.config/flotilla/config.json
export BOAT_API_KEY=standin-not-a-real-key
cd /home/user/proof
exec node /home/user/flotilla-public/bin/flotilla.mjs ui --port 4517 --no-open
