import { stringify } from 'yaml';

type Environment = Record<string, string | null>;
type HostedDependency = {
  id: string;
  capability: string;
  modes: ('managed' | 'shared' | 'bundled')[];
  bundledService?: string;
  callbackPaths?: string[];
  credentialOutputs?: Record<string, 'value' | 'secret'>;
  inputs: { service: string; input: string; output: string }[];
};
export interface Deployment {
  product: string;
  displayName: string;
  consumerImage?: boolean;
  local: {
    port: number;
    identityPort: number;
    mailPort: number;
    databaseVolume: string;
    postgresPassword: string;
    identityPassword: string;
    accountAdminPassword: string;
    identityImage: string;
    identity: Environment;
    app: Environment;
  };
  keycloak: {
    theme?: string;
    logo?: string;
    palette?: string;
    scripts?: string;
    smtpFrom: string;
    smtpFromDisplayName?: string;
    redirectPaths: string[];
    logoutPath: string;
    realmOptions?: Record<string, unknown>;
    protocolMappers?: unknown[];
  };
  hosted: {
    app: Environment;
    customerSecrets?: string[];
    buildArgs?: Record<string, string>;
    companions?: Record<string, Record<string, unknown>>;
    volumes?: string[];
    dependencies?: HostedDependency[];
    bundledPostgres?: true;
  };
}

export const deploymentDirectory = '.treeseed-deploy';
const postgresImage = 'postgres:18.7-bookworm@sha256:e742a2668255221388004f3a42b6150a2103f5054ab3a4a93ae9e4f01e551c35';
const mailImage = 'axllent/mailpit:v1.34.1@sha256:1c0beb8db617aa61841cfcbb166529a6c246f606059038e3b0bf08d609fbfb3d';
const exportDirectory = '/var/lib/treeseed/exports';
const healthy = { condition: 'service_healthy' };
const healthPath = '/readyz';
const interval = '2s';
const timeout = '3s';
const memory = (size: string) => ({ mem_limit: size, memswap_limit: size });
const health = (test: string[], retries: number) => ({ test, interval, timeout, retries });
const loopback = (port: string) => 'http://127.0.0.1:' + port;
const variable = (name: string, fallback?: string | number) => '${' + name + (fallback === undefined ? '' : ':-' + fallback) + '}';
const pgBindings = {
  PGHOST: 'PGHOST',
  PGPORT: 'PGPORT',
  PGDATABASE: 'POSTGRES_DB',
  PGUSER: 'POSTGRES_USER',
  PGPASSWORD: 'POSTGRES_PASSWORD',
};

function localCompose({ product, local }: Deployment) {
  const env = product.toUpperCase().replaceAll('-', '_');
  const appPort = variable(env + '_PORT', local.port);
  const identityPort = variable(env + '_IDENTITY_PORT', local.identityPort);
  const appOrigin = loopback(appPort);
  const password = variable(env + '_DATABASE_PASSWORD', 'local-' + product + '-database');
  const kit = './' + deploymentDirectory;
  return {
    name: product,
    services: {
      postgres: {
        image: postgresImage,
        ...memory('512m'),
        environment: {
          POSTGRES_PASSWORD: local.postgresPassword,
          APP_DATABASE: product,
          APP_DATABASE_PASSWORD: password,
          KEYCLOAK_DATABASE_PASSWORD: local.identityPassword,
        },
        volumes: [local.databaseVolume + ':/var/lib/postgresql', kit + '/initialize.sh:/docker-entrypoint-initdb.d/10-publishing.sh:ro'],
        healthcheck: health(['CMD-SHELL', 'pg_isready -h 127.0.0.1 -U "$${POSTGRES_USER:-postgres}" -d "$${POSTGRES_DB:-postgres}"'], 30),
      },
      identity: {
        image: local.identityImage,
        build: { context: kit + '/identity', args: { THEME: product } },
        ...memory('2g'),
        command: ['start-dev', '--import-realm'],
        environment: {
          JAVA_OPTS_KC_HEAP: '-XX:InitialRAMPercentage=12.5 -XX:MaxRAMPercentage=50',
          JAVA_OPTS_APPEND: '-XX:ActiveProcessorCount=4',
          KC_DB: 'postgres',
          KC_DB_URL: 'jdbc:postgresql://postgres:5432/keycloak',
          KC_DB_USERNAME: 'keycloak',
          KC_DB_PASSWORD: local.identityPassword,
          KC_HOSTNAME: loopback(identityPort),
          KC_HEALTH_ENABLED: 'true',
          KC_BOOTSTRAP_ADMIN_USERNAME: 'local-admin',
          KC_BOOTSTRAP_ADMIN_PASSWORD: local.accountAdminPassword,
          [env + '_ORIGIN']: appOrigin,
          ...local.identity,
        },
        ports: ['127.0.0.1:' + identityPort + ':8080'],
        volumes: [kit + '/realm.json:/opt/keycloak/data/import/' + product + '-realm.json:ro'],
        depends_on: { postgres: healthy },
        healthcheck: health(['CMD', 'bash', '-ec', "exec 3<>/dev/tcp/127.0.0.1/9000; printf 'HEAD /health/ready HTTP/1.0\\r\\n\\r\\n' >&3; grep -q '^HTTP/1.[01] 200' <&3"], 60),
      },
      mail: {
        image: mailImage,
        ...memory('128m'),
        environment: { MP_DATABASE: '/data/mailpit.db' },
        volumes: ['mail:/data'],
        ports: ['127.0.0.1:' + variable(env + '_MAIL_PORT', local.mailPort) + ':8025'],
      },
      app: {
        image: variable(env + '_IMAGE', product + '-local:development'),
        build: '.',
        ...memory('768m'),
        environment: {
          PGHOST: 'postgres',
          PGDATABASE: product,
          PGUSER: product,
          PGPASSWORD: password,
          HOST: '0.0.0.0',
          PORT: String(local.port),
          [env + '_ORIGIN']: appOrigin,
          TREESEED_EXPORT_DIRECTORY: exportDirectory,
          ...local.app,
        },
        volumes: ['exports:' + exportDirectory],
        ports: ['127.0.0.1:' + appPort + ':' + local.port],
        depends_on: { postgres: healthy, identity: healthy },
        healthcheck: health(['CMD', 'node', '-e', 'fetch(' + JSON.stringify(loopback(String(local.port)) + healthPath) +
          ').then(response => { if (!response.ok) process.exit(1); }).catch(() => process.exit(1));'], 30),
      },
    },
    volumes: { [local.databaseVolume]: null, exports: null, mail: null },
  };
}

function hostedCompose({ product, local, hosted }: Deployment) {
  const env = product.toUpperCase().replaceAll('-', '_');
  const dependencies = hosted.dependencies ?? [];
  const bundledPostgres = hosted.bundledPostgres;
  const mappedInputs = dependencies.flatMap(({ inputs }) => inputs)
    .filter(({ service }) => service === 'app');
  return {
    services: {
      ...(bundledPostgres ? { postgres: {
        image: postgresImage,
        expose: ['5432'],
        environment: { POSTGRES_DB: product, POSTGRES_USER: product, POSTGRES_PASSWORD: null },
        volumes: ['database:/var/lib/postgresql'],
      } } : !dependencies.length ? { postgres: { image: postgresImage } } : {}),
      ...hosted.companions,
      app: {
        build: hosted.buildArgs ? { context: '.', args: hosted.buildArgs } : '.',
        expose: [String(local.port)],
        ...(bundledPostgres && { depends_on: ['postgres'] }),
        volumes: ['exports:' + exportDirectory],
        environment: {
          HOST: '0.0.0.0',
          PORT: String(local.port),
          [env + '_DEPLOY_PROFILE']: 'hosted',
          [env + '_ORIGIN']: null,
          ...(bundledPostgres && { DATABASE_URL: null }),
          ...(!dependencies.length && { TREESEED_EXPORT_DIRECTORY: exportDirectory }),
          ...Object.fromEntries(mappedInputs.map(({ input }) => [input, null])),
          ...hosted.app,
          ...(!dependencies.length && Object.fromEntries(Object.keys(pgBindings).map(key => [key, null]))),
        },
        ...(dependencies.length && { 'x-platfolio': { public: true, healthPath } }),
      },
    },
    volumes: { exports: null, ...(bundledPostgres && { database: null }),
      ...Object.fromEntries((hosted.volumes ?? []).map(name => [name, null])) },
    ...(dependencies.length && { 'x-platfolio': { dependencies } }),
  };
}

function platfolio({ hosted }: Deployment) {
  const legacyDatabase = !hosted.dependencies?.length;
  return {
    platform: legacyDatabase ? { resources: { database: { name: 'postgres', kind: 'postgres' } } } : {},
    services: { app: { hosting: {
      public: true,
      healthPath,
      ...(legacyDatabase && { references: Object.entries(pgBindings).map(([variable, output]) => ({ variable, database: 'postgres', output })) }),
      ...(hosted.customerSecrets?.length && { secrets: hosted.customerSecrets.map(name => ({ name, source: 'customer-held' })) }),
    } } },
  };
}

export function composeFiles(config: Deployment) {
  return Object.entries({
    'compose.yaml': localCompose(config),
    'compose.platfolio.yaml': hostedCompose(config),
    '.platfolio/hosting.yaml': platfolio(config),
  }).map(([file, content]) => [file, '# Generated by trsd deployment render from deployment.yml.\n' + stringify(content, { lineWidth: 0 })] as const);
}

export function realmFor({ product, displayName, keycloak }: Deployment) {
  const origin = variable(product.toUpperCase().replaceAll('-', '_') + '_ORIGIN');
  return {
    ...keycloak.realmOptions,
    realm: product,
    loginTheme: product,
    displayName,
    enabled: true,
    registrationAllowed: false,
    resetPasswordAllowed: true,
    clients: [{
      clientId: product + '-web',
      enabled: true,
      publicClient: true,
      standardFlowEnabled: true,
      directAccessGrantsEnabled: false,
      redirectUris: keycloak.redirectPaths.map(path => origin + path),
      webOrigins: [origin],
      attributes: { 'pkce.code.challenge.method': 'S256', 'post.logout.redirect.uris': origin + keycloak.logoutPath },
      ...(keycloak.protocolMappers && { protocolMappers: keycloak.protocolMappers }),
    }],
    smtpServer: {
      host: 'mail',
      port: '1025',
      from: keycloak.smtpFrom,
      ...(keycloak.smtpFromDisplayName && { fromDisplayName: keycloak.smtpFromDisplayName }),
    },
  };
}
