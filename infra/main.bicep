@description('Azure region for all resources')
param location string = resourceGroup().location

@description('Base name prefix for resources')
param appName string = 'makerscorner'

@description('Full container image URI (e.g. ghcr.io/sricharan5865/makerscorner:latest)')
param containerImage string

@description('PostgreSQL administrator username')
param postgresAdminUser string = 'pgadmin'

@description('PostgreSQL Flexible Server SKU name')
param postgresSkuName string = 'Standard_B2s'

@secure()
@description('Optional external managed PostgreSQL URL (e.g. Neon/Supabase). When set, skips Azure PostgreSQL provisioning.')
param externalDatabaseUrl string = ''

@secure()
@description('PostgreSQL administrator password (required only when externalDatabaseUrl is empty)')
param postgresAdminPassword string = ''

@secure()
@description('JWT signing secret (min 16 random chars)')
param jwtSecret string

@secure()
@description('AES-256-GCM encryption key for stored AI credentials (min 16 random chars)')
param secretEncryptionKey string

@description('Comma-separated allowed origins (e.g. https://yourdomain.com,https://www.yourdomain.com)')
param clientOrigin string = ''

var uniqueSuffix = uniqueString(resourceGroup().id)
var logAnalyticsName = '${appName}-logs-${uniqueSuffix}'
var storageAccountName = toLower(take('${replace(appName, '-', '')}st${uniqueSuffix}', 24))
var pgServerName = '${appName}-pg-${uniqueSuffix}'
var containerEnvName = '${appName}-env'
var containerAppName = '${appName}-app'
var pgDatabaseName = 'makerscorner'
var uploadsShareName = 'uploads'

resource logAnalytics 'Microsoft.OperationalInsights/workspaces@2022-10-01' = {
  name: logAnalyticsName
  location: location
  properties: {
    sku: {
      name: 'PerGB2018'
    }
    retentionInDays: 30
  }
}

resource storageAccount 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: storageAccountName
  location: location
  sku: {
    name: 'Standard_LRS'
  }
  kind: 'StorageV2'
  properties: {
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
  }
}

resource fileService 'Microsoft.Storage/storageAccounts/fileServices@2023-05-01' = {
  parent: storageAccount
  name: 'default'
}

resource uploadsShare 'Microsoft.Storage/storageAccounts/fileServices/shares@2023-05-01' = {
  parent: fileService
  name: uploadsShareName
  properties: {
    shareQuota: 10
  }
}

resource pgServer 'Microsoft.DBforPostgreSQL/flexibleServers@2023-06-01-preview' = if (empty(externalDatabaseUrl)) {
  name: pgServerName
  location: location
  sku: {
    name: postgresSkuName
    tier: 'Burstable'
  }
  properties: {
    version: '16'
    administratorLogin: postgresAdminUser
    administratorLoginPassword: postgresAdminPassword
    storage: {
      storageSizeGB: 32
    }
    backup: {
      backupRetentionDays: 7
      geoRedundantBackup: 'Disabled'
    }
    highAvailability: {
      mode: 'Disabled'
    }
  }
}

resource pgDatabase 'Microsoft.DBforPostgreSQL/flexibleServers/databases@2023-06-01-preview' = if (empty(externalDatabaseUrl)) {
  parent: pgServer
  name: pgDatabaseName
  properties: {
    charset: 'UTF8'
    collation: 'en_US.utf8'
  }
}

resource pgFirewallAzure 'Microsoft.DBforPostgreSQL/flexibleServers/firewallRules@2023-06-01-preview' = if (empty(externalDatabaseUrl)) {
  parent: pgServer
  name: 'AllowAllAzureServicesAndResourcesWithinAzureIps'
  properties: {
    startIpAddress: '0.0.0.0'
    endIpAddress: '0.0.0.0'
  }
}

resource containerEnv 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: containerEnvName
  location: location
  properties: {
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logAnalytics.properties.customerId
        sharedKey: logAnalytics.listKeys().primarySharedKey
      }
    }
  }
}

resource envStorage 'Microsoft.App/managedEnvironments/storages@2024-03-01' = {
  parent: containerEnv
  name: 'uploads-storage'
  properties: {
    azureFile: {
      accountName: storageAccount.name
      accountKey: storageAccount.listKeys().keys[0].value
      shareName: uploadsShareName
      accessMode: 'ReadWrite'
    }
  }
}

var databaseUrl = !empty(externalDatabaseUrl)
  ? externalDatabaseUrl
  : 'postgresql://${uriComponent(postgresAdminUser)}:${uriComponent(postgresAdminPassword)}@${pgServer.?properties.fullyQualifiedDomainName ?? ''}:5432/${pgDatabaseName}?sslmode=require&schema=public'

resource containerApp 'Microsoft.App/containerApps@2024-03-01' = {
  name: containerAppName
  location: location
  properties: {
    managedEnvironmentId: containerEnv.id
    configuration: {
      ingress: {
        external: true
        targetPort: 4000
        transport: 'auto'
        allowInsecure: false
      }
      secrets: [
        {
          name: 'database-url'
          value: databaseUrl
        }
        {
          name: 'jwt-secret'
          value: jwtSecret
        }
        {
          name: 'secret-encryption-key'
          value: secretEncryptionKey
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'makerscorner-app'
          image: containerImage
          resources: {
            cpu: json('0.5')
            memory: '1Gi'
          }
          env: [
            { name: 'NODE_ENV', value: 'production' }
            { name: 'PORT', value: '4000' }
            { name: 'SERVE_STATIC', value: 'true' }
            { name: 'TRUST_PROXY_HOPS', value: '1' }
            { name: 'CLIENT_ORIGIN', value: clientOrigin }
            { name: 'DATABASE_URL', secretRef: 'database-url' }
            { name: 'JWT_SECRET', secretRef: 'jwt-secret' }
            { name: 'SECRET_ENCRYPTION_KEY', secretRef: 'secret-encryption-key' }
          ]
          volumeMounts: [
            {
              volumeName: 'uploads-volume'
              mountPath: '/app/server/uploads'
            }
          ]
          probes: [
            {
              type: 'Liveness'
              httpGet: {
                path: '/api/health'
                port: 4000
              }
              initialDelaySeconds: 15
              periodSeconds: 30
            }
            {
              type: 'Readiness'
              httpGet: {
                path: '/api/health'
                port: 4000
              }
              initialDelaySeconds: 10
              periodSeconds: 10
            }
          ]
        }
      ]
      scale: {
        minReplicas: 1
        maxReplicas: 1
      }
      volumes: [
        {
          name: 'uploads-volume'
          storageName: envStorage.name
          storageType: 'AzureFile'
        }
      ]
    }
  }
}

output containerAppFqdn string = containerApp.properties.configuration.ingress.fqdn
output containerAppName string = containerApp.name
