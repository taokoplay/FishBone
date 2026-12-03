# frozen_string_literal: true

require 'base64'
require 'digest'
require 'fileutils'
require 'yaml'

artifact_dir, release_dir = ARGV
abort 'Usage: ruby scripts/collect-release-assets.rb <artifacts> <release-assets>' unless artifact_dir && release_dir

FileUtils.mkdir_p(release_dir)
mac_arches = %w[arm64 x64]
%w[macos-arm64 macos-x64 windows-x64 linux-x64].each do |platform|
  folder = File.join(artifact_dir, platform)
  abort "Missing artifact directory: #{folder}" unless File.directory?(folder)

  Dir.children(folder).sort.each do |name|
    next if platform.start_with?('macos-') && name == 'latest-mac.yml'

    destination = File.join(release_dir, name)
    abort "Duplicate release asset: #{name}" if File.exist?(destination)
    FileUtils.cp(File.join(folder, name), destination)
  end
end

mac_feeds = mac_arches.to_h do |arch|
  filename = File.join(artifact_dir, "macos-#{arch}", 'latest-mac.yml')
  feed = YAML.safe_load(File.read(filename))
  files = feed.fetch('files')
  zip = files.find { |file| file.fetch('url').end_with?('.zip') }
  unless zip && zip.fetch('url').include?('arm64') == (arch == 'arm64')
    abort "Missing or mislabeled macOS #{arch} ZIP in #{filename}"
  end

  files.each do |file|
    name = file.fetch('url')
    abort "Invalid macOS asset name: #{name}" unless File.basename(name) == name

    asset = File.join(artifact_dir, "macos-#{arch}", name)
    unless File.size(asset) == file.fetch('size') && Base64.strict_encode64(Digest::SHA512.file(asset).digest) == file.fetch('sha512')
      abort "Manifest checksum or size mismatch: #{name}"
    end
  end
  [arch, feed]
end

arm = mac_feeds.fetch('arm64')
intel = mac_feeds.fetch('x64')
abort 'macOS manifests have different versions' unless arm.fetch('version') == intel.fetch('version')

# Keep Intel as the legacy path. Current MacUpdater chooses from files using hardware architecture.
merged = intel.merge('files' => arm.fetch('files') + intel.fetch('files'))
File.write(File.join(release_dir, 'latest-mac.yml'), YAML.dump(merged))
puts "Collected release assets with arm64 and x64 updates for macOS #{merged.fetch('version')}"
