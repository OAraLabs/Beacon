# Setting up Beacon

Beacon is the app you chat in. Prometheus is your assistant's brain, and it runs on a computer you own. This page covers setting both up, how updates work, and what the common messages mean. For the short version, see the [README](../README.md#connection-setup).

**On a Mac with Apple silicon you don't need a terminal:** [install Beacon](#install), open it, and it sets Prometheus up for you.

## Install

Download the file for your computer from [Releases → Latest](https://github.com/OAraLabs/beacon/releases/latest).

- **macOS, Apple Silicon:** open `Beacon-<version>-arm64.dmg`, agree to the license, and drag Beacon to Applications.
- **Linux, AppImage (x86_64):** make it executable, then run it:

  ```sh
  chmod +x Beacon-<version>-x86_64.AppImage
  ./Beacon-<version>-x86_64.AppImage
  ```

  If your desktop has zenity, Xdialog or kdialog, the first run shows the license for you to agree to. Keep the AppImage somewhere you can write to, such as your home folder: it updates itself in place.
- **Debian / Ubuntu, amd64:**

  ```sh
  sudo apt install ./Beacon-<version>-amd64.deb
  ```

- **Windows:** coming soon.

Beacon runs on **macOS on Apple silicon** and **64-bit x86 Linux**. The macOS app is signed and notarized by Apple. The Linux packages are not signed, which is normal for Linux.

## First time: set it up on this Mac

1. **Open Beacon and choose Get started.** Beacon asks whether you already have Prometheus. Choose **No, set it up on this Mac**.
2. **Choose Set up Prometheus.** Beacon gets it from OAra Labs (about 71 MB), checks that it's genuine, puts it in your Applications folder and starts it. Your Mac shows a note that Prometheus was added to Login Items: that keeps your assistant running when Beacon is closed.
3. **Choose how your assistant thinks.**
   - **Privately on this Mac:** open an AI app such as Ollama or LM Studio, with an AI ready to use in it, before you reach this step. Beacon finds it by itself. It's free, and your messages stay on this Mac.
   - **With a cloud AI:** your messages go to the company you pick. Sign in with OpenRouter, or paste a key from Anthropic (Claude), OpenAI (ChatGPT) or Google (Gemini). OpenRouter, Anthropic and OpenAI need credit or a payment method on your account; a ChatGPT Plus or Claude Pro plan doesn't cover this. Google has a free tier, but for now it has to be an older key, one that starts with `AIza`.
4. **Say hello.** Send the first message. When your assistant answers, choose **Start chatting**.

You need macOS 13 or later and about 2 GB of free space.

## You already have Prometheus on another computer

Choose **Yes, connect to it**. Beacon looks on this computer and your home network, and your Mac asks for permission to look. Pick the computer, then approve the request in Beacon on the computer running Prometheus. Check that both show the same four digits.

If Beacon can't find it, make sure that computer is awake and on the same network, or choose **Advanced** to type its address.

## Connecting another way: pair with a code

This is the older setup, for a Prometheus you run from a terminal. Beacon offers it as **Connect another way** when the computer you picked can't approve this one, or didn't. You need:

- **A Prometheus daemon** that Beacon can reach:

  ```sh
  brew install oaralabs/tap/oara
  ```

  or

  ```sh
  pip install oara-prometheus
  ```

- **Ports 8005 (REST) and 8010 (WebSocket)** reachable from Beacon. This setup always connects on these two ports, and ignores any port typed into the address.

The daemon's command is `oara`. Older documentation and some Beacon versions say `prometheus daemon` and `prometheus setup`: `prometheus` is still an alias for `oara`, so either works.

![The Connect step of setup: gateway address, 6-digit pairing code, Test and Pair](../assets/setup-connect.png)

1. **Start the daemon** on the machine that will run it:

   ```sh
   oara daemon
   ```

   With no configuration yet, it starts in **setup mode** and prints a banner, once, with a **6-digit pairing code**. The code is valid for 15 minutes, for one client, with 5 tries. If it expires or locks, restart `oara daemon` to get a new one.

2. **Open the older setup in Beacon** with **Connect another way**: *Welcome · Connect · Model · Identity · Gateways · Apply & wake · Smoke test · First flight*.

3. **Connect.** On the **Pairing code** tab, fill in:
   - **Gateway address**: the daemon machine's Tailscale name or address, or `localhost` if the daemon runs on this machine. Beacon refuses an unencrypted connection to an address on your home network; connect to that computer with **Yes, connect to it** instead.
   - **Pairing code**: the 6 digits from the banner.

   **Test** is optional and checks the address. **Pair** connects.

4. **Finish setting up the daemon from Beacon.** You don't need the daemon's terminal for this.
   - **Model**: Beacon asks the daemon to look for a local model server: llama.cpp, Ollama, LM Studio or vLLM. If none answers, start one (for example `ollama serve`) and choose **Re-detect**, or enter a custom URL. Cloud models appear only if your daemon offers them.
   - **Identity**: name your agent and give it a persona.
   - **Gateways**: connect Telegram, Slack or Discord, or choose **Skip all — chat from Beacon only for now**. You can add one later with `oara setup --gateway-only` on the daemon.
   - **Apply & wake**: writes the configuration and waits, for up to 3 minutes, for the daemon to come up.
   - **Smoke test**: sends a real test message and waits for the reply.
   - **First flight**: choose **Enter Beacon**.

## Daemon already set up: use its API token

On the **Connect** step, open the **API token** tab and enter the gateway address and the daemon's API token (its `PROMETHEUS_API_TOKEN`). Leave the token blank if your daemon has none set. Choose **Connect**. Setup skips the steps your daemon has already done.

If a daemon is still in setup mode, it refuses a token, and Beacon asks for the pairing code instead.

## Changing the connection later

Open **Settings…** (`⌘,` on macOS) to reach **Connection Settings**, where you can change the gateway URLs and the token.

## Where your credentials go

The address is stored on this computer. The token the daemon sends back when you pair (or the one you enter) is encrypted with your OS keychain. On Linux with no keyring service running, Beacon falls back to Electron's `basic_text` storage, which uses a fixed key and does not protect the token from anyone who can read your files.

## Updates

![Connection Settings, with Updates at the bottom: up to date (v0.3.0) and Check for updates](../assets/settings-updates.png)

Beacon keeps itself up to date from this repository's releases. It checks about 30 seconds after launch and every 4 hours after that, downloads a new version in the background, and installs it when you quit. In **Settings → Updates** you can check now with **Check for updates**, and install a downloaded update straight away with **Restart & install**.

All three builds update themselves:

- **macOS:** the new version installs when you quit.
- **AppImage:** the new version replaces the AppImage file when you quit, so it has to be in a folder you can write to.
- **`.deb`:** when you quit, Beacon asks for your administrator password to install the new package. If no password prompt can appear (for example, over SSH), install it yourself from [Releases](https://github.com/OAraLabs/beacon/releases): `sudo apt install ./Beacon-<version>-amd64.deb`.

## When something goes wrong

| Beacon says | What to do |
|---|---|
| Nothing answered at that address — check the host and that the daemon is running. | Check the address, that `oara daemon` is running, and that ports 8005 and 8010 are reachable from this computer. |
| This daemon is in SETUP MODE — pair with the 6-digit code from its terminal. | Use the **Pairing code** tab with the code from the daemon's banner. |
| The daemon answered but rejected the token — check it (or pair with a code). | Re-enter the token, or pair with a code instead. |
| Wrong pairing code — N attempts remaining | Re-type the 6 digits from the banner. |
| Pairing locked (too many attempts), Pairing code expired, or That code was already used | Restart `oara daemon` on its machine for a new code. |
| The daemon never answered /api/status — check its terminal for errors. | Look at the daemon's terminal output; it failed to come up with the new configuration. |
| No reply within two minutes — the model may still be loading. | Wait and retry the smoke test, or continue and try chatting later. |

Still stuck? [Open an issue](https://github.com/OAraLabs/beacon/issues/new/choose); the form says what to include.
