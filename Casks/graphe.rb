# The template for the cask in AadiXC0DE/homebrew-tap. The release workflow
# writes the version and both checksums; a real one committed here goes stale.

cask "graphe" do
  arch arm: "arm64", intel: "x64"

  version "REPLACED_BY_RELEASE_WORKFLOW"
  sha256 arm:   "REPLACED_BY_RELEASE_WORKFLOW",
         intel: "REPLACED_BY_RELEASE_WORKFLOW"

  # The zip is the smaller download, and Homebrew has nothing to mount.
  url "https://github.com/AadiXC0DE/graphe/releases/download/v#{version}/Graphe-#{version}-#{arch}.zip",
      verified: "github.com/AadiXC0DE/graphe/"
  name "Graphe"
  desc "Desktop app for working with coding agents"
  homepage "https://usegraphe.com/"

  livecheck do
    url :url
    strategy :github_latest
  end

  auto_updates false
  depends_on macos: :ventura

  app "Graphe.app"

  # Not ~/.pi, which belongs to Pi, and never a project folder.
  zap trash: [
    "~/Library/Application Support/Graphe",
    "~/Library/Caches/xyz.graphe",
    "~/Library/Preferences/xyz.graphe.plist",
    "~/Library/Saved Application State/xyz.graphe.savedState",
  ]

  caveats <<~EOS
    Graphe is ad-hoc signed, not notarized by Apple. On first launch macOS
    may require approval through "Open Anyway" in System Settings,
    Privacy & Security. This cask does not bypass Gatekeeper.
  EOS
end
