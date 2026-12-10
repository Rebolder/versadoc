#!/bin/bash
# Путь к библиотекам (пакеты Ubuntu: libpostgresql-jdbc-java, libjackson2-*, libjbcrypt-java, libpdfbox2-java, libjakarta-mail-java)
J=/usr/share/java
echo "$J/postgresql.jar:$J/jackson-core.jar:$J/jackson-databind.jar:$J/jackson-annotations.jar:$J/jbcrypt.jar:$J/pdfbox2.jar:$J/fontbox2.jar:$J/commons-logging.jar:$J/jakarta-mail.jar:$J/jakarta-activation.jar"
