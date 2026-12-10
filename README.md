# PocketTeX – offline LaTeX editor for iPad

An Overleaf-style editor that compiles LaTeX **on your iPad**, with no internet connection, using pdfTeX compiled to WebAssembly (SwiftLaTeX).

## One-time setup (≈10 minutes)

1. **Create the repository.** On github.com: **New repository** → name it `pockettex` → **Public**. The free GitHub Pages plan needs a public repo. → **Create**.
2. **Upload the files.** On the new repo page, click **uploading an existing file**. Drag in **everything** from this folder, including the `.github` folder (it holds the deploy workflow), then click **Commit changes**.
   - On iPad: unzip `pockettex.zip` in the Files app first. If the `.github` folder doesn't upload, create it by hand: **Add file → Create new file**, name it `.github/workflows/deploy.yml`, and paste in the file's contents.
3. **Turn on Pages.** In the repo, open **Settings → Pages → Source** and choose **GitHub Actions**.
4. **Wait for the build.** Open the **Actions** tab. The "Build and deploy PocketTeX" run downloads the TeX engine and publishes the site (about 1 minute). If it ran before Pages was turned on, click **Run workflow** to run it again.
5. **Open it on the iPad.** In Safari, go to `https://YOUR-USERNAME.github.io/pockettex/`.
6. **Install it.** In Safari, tap **Share → Add to Home Screen**. From now on, always open PocketTeX from the Home Screen icon.
7. **Prepare it for offline use (while online).** Open the app → **☰ → Prepare for offline use**. This compiles the IEEE and Beamer templates once, which downloads and stores every package they use.
8. **Test it.** Turn on Airplane Mode, open the app, and press Compile.

## Daily use
- **☰ Projects:** create new projects (IEEE paper, Beamer + Python, blank), switch, rename, delete.
- **Files pane:** ＋ new file, ⇧ import files or a .zip from the Files app. ★ marks the main file.
- **Compile:** the ▶ button or ⌘S / ⌘↩ on a keyboard. The app runs extra passes automatically for references and BibTeX.
- **PDF ⇩** saves the PDF. **Export project (.zip)** backs up everything to Files/iCloud.
- **⇆** switches between split, editor-only and preview-only layouts.

## Good to know
- **Back up regularly** with *Export project*. iPadOS can clear website storage if the app goes unused for weeks.
- **New packages:** a package your templates don't use is downloaded the first time you compile a document that needs it, so do that once while online.
- **Python code in slides:** use `listings` with `\begin{frame}[fragile]`. `minted` cannot work offline, because it needs Python while compiling.
- Engine: pdfLaTeX + BibTeX. XeLaTeX/LuaLaTeX and `biber` are not included.

## Updating the app
Edit files in the repo and commit; the site rebuilds automatically. Bump `VERSION` in `sw.js` so the iPad picks up the change. It then updates the next time you open the app online.
