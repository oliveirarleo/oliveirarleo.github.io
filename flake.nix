{
  inputs = {
    flake-utils.url = "github:numtide/flake-utils";
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs = inputs:
    let
      dev = inputs.flake-utils.lib.eachDefaultSystem (system:
        let
          pkgs = (import (inputs.nixpkgs) { inherit system; });
        in {
          packages = {
            default = pkgs.callPackage ./nixos/wishlist/package.nix {
              src = ./.;
              nodejs = pkgs.nodejs_26;
            };
            wishlist-api = pkgs.callPackage ./nixos/wishlist/package.nix {
              src = ./.;
              nodejs = pkgs.nodejs_26;
            };
          };

          devShells.default = with pkgs; pkgs.mkShellNoCC {
            buildInputs = [
              musl
              nodejs_26
              pnpm
            ];
          };
        }
      );
    in dev // {
      nixosModules.default = import ./nixos/wishlist/default.nix;
    };
}
