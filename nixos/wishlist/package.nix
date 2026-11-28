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
  npmDepsHash = "sha256-FDJ/Okq/RTl2+hf57iiwVe71yuUm0EmA73RvoSQazRI=";
  npmInstallFlags = [ "--ignore-scripts" ];
  # Vite+ bundles the API into dist/api: one file plus the migrations folder.
  npmBuildScript = "build:api";

  installPhase = ''
    runHook preInstall
    mkdir -p $out/lib/wishlist $out/bin
    cp -r dist/api/. $out/lib/wishlist/
    cat > $out/bin/wishlist-api <<EOF
    #!${nodejs}/bin/node
    import "$out/lib/wishlist/index.mjs";
    EOF
    chmod +x $out/bin/wishlist-api
    runHook postInstall
  '';

  meta = {
    description = "Immutable Christmas wishlist API";
    mainProgram = "wishlist-api";
  };
}
