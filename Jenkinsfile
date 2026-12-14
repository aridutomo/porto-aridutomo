// Deploy production -> https://aridutomo.anaki.id (dijalankan Jenkins di server KAWALI).
pipeline {
    agent any
    options {
        disableConcurrentBuilds()
        timeout(time: 30, unit: 'MINUTES')
        buildDiscarder(logRotator(numToKeepStr: '10'))
    }
    stages {
        stage('Deploy') {
            steps {
                sh 'bash /home/KAWALI/infra/jenkins/pipelines/deploy-porto.sh production'
            }
        }
    }
}
