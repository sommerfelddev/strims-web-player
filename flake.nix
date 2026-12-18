{
  description = "Static Strims viewer development tools";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/23bf3288d87fd6d46b0f2ef6e7050b770839f5d6";
  outputs = { nixpkgs, ... }:
    let
      pkgs = nixpkgs.legacyPackages.x86_64-linux;
      deploymentTools = with pkgs; [
        just nodejs_24 corepack chromium wrangler python3
      ];
    in {
      devShells.x86_64-linux.deploy = pkgs.mkShell {
        packages = deploymentTools;
      };
      devShells.x86_64-linux.default = pkgs.mkShell {
        packages = with pkgs; deploymentTools ++ [
          git rustc cargo lld protobuf pkg-config ffmpeg firefox geckodriver
          openssl curl gnutar gzip patch caddy nginx actionlint
        ];
        shellHook = ''
          export PATH="$PWD/.build/bin:$PATH"
          export CARGO_HOME="$PWD/.build/cargo"
          export CARGO_TARGET_DIR="$PWD/.build/target"
          export CARGO_PROFILE_TEST_DEBUG=0
        '';
      };
    };
}
