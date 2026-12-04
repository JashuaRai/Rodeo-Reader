# MacBook Air deployment

The server Mac runs `scripts/deploy-mac.sh` through the user LaunchAgent `com.jashua.rodeoreader.deploy-air`. The job checks GitHub's `main` every minute, builds the Apple silicon app, and keeps the latest ZIP on the server. It retries over the existing `air` SSH connection. If Rodeo Reader is open on the Air, the job installs after it closes. The next launch uses the updated app.

On the server, compare GitHub's merge commit with the commit in the deployment status file.

```sh
cat "$HOME/Library/Application Support/Rodeo Reader Deployment/deployment.status"
launchctl print "gui/$(id -u)/com.jashua.rodeoreader.deploy-air"
```

`installed` means the job confirmed the build on the Air. `pending` means it will retry. The LaunchAgent writes build and SSH output to `deployment.log` in the same directory. For a manual retry, run `launchctl kickstart "gui/$(id -u)/com.jashua.rodeoreader.deploy-air"` on the server.

The job needs Node.js, the Xcode Command Line Tools, and noninteractive SSH access to the Apple silicon Mac. Its script takes the server state directory and the SSH host alias. Keep the LaunchAgent's script path outside the source checkout so it continues running while the checkout changes.
