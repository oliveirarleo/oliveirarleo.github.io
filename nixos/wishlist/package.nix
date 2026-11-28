{ lib, buildNpmPackage, nodejs, src }:

buildNpmPackage {
  pname = "wishlist-api";
  version = "1.0.0";

  src = lib.cleanSourceWith {
    src = src;
    filter = path: type:
      let base = baseNameOf path;
      in !(builtins.elem base [ ".git" "node_modules" ".env" ".dev.env" "dist" ".astro" "data" "result" ]);
  };

  inherit nodejs;
  npmDepsHash = "sha256-E1Oxvmrdn9680mV4z/kMWZXk515mT9fiU9Ank/57K5k=";
  npmInstallFlags = [ "--omit=dev" "--ignore-scripts" ];
  dontNpmBuild = true;

  installPhase = ''
    runHook preInstall
    mkdir -p $out/lib/wishlist $out/bin
    cp -r package.json node_modules server shared $out/lib/wishlist/
    cat > $out/bin/wishlist-api <<EOF
    #!${nodejs}/bin/node
    import "$out/lib/wishlist/server/index.ts";
    EOF
    chmod +x $out/bin/wishlist-api
    runHook postInstall
  '';

  meta = {
    description = "Immutable Christmas wishlist API";
    mainProgram = "wishlist-api";
  };
}
