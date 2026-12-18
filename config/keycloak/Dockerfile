FROM quay.io/keycloak/keycloak:26.7.2@sha256:9d1f1b2b7261ff53c66cb1092dfcdc34a5fb77e81f9e6a6e75b8b6a795de8067
COPY --chown=1000:0 config/keycloak/themes/treeseed /opt/keycloak/themes/treeseed
COPY --chown=1000:0 packages/ui/src/assets/treeseed-logo.png /opt/keycloak/themes/treeseed/login/resources/img/logo.png
COPY --chown=1000:0 packages/ui/src/theme.css /opt/keycloak/themes/treeseed/login/resources/css/palette.css
