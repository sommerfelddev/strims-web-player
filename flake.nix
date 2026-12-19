{
  description = "Static Strims viewer development tools";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/23bf3288d87fd6d46b0f2ef6e7050b770839f5d6";
  outputs = { nixpkgs, ... }:
    let
      pkgs = nixpkgs.legacyPackages.x86_64-linux;
      buildShell = extraTools: pkgs.mkShell {
        packages = with pkgs; [
          just nodejs_24 corepack python3 git rustc cargo lld protobuf pkg-config
          openssl curl gnutar gzip patch actionlint
        ] ++ extraTools;
        shellHook = ''
          export PATH="$PWD/.build/bin:$PATH"
          export CARGO_HOME="$PWD/.build/cargo"
          export CARGO_TARGET_DIR="$PWD/.build/target"
          export CARGO_PROFILE_TEST_DEBUG=0
        '';
      };
    in {
      devShells.x86_64-linux = {
        ci = buildShell [];
        deploy = pkgs.mkShell {
          packages = with pkgs; [ nodejs_24 wrangler python3 ];
        };
        default = buildShell (with pkgs; [
          chromium firefox geckodriver ffmpeg wrangler caddy nginx
        ]);
      };
    };
}
