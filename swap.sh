#!/bin/bash

echo "== Hapus swap lama =="
swapoff /swapfile 2>/dev/null
rm -f /swapfile

echo "== Buat swap 4GB =="
dd if=/dev/zero of=/swapfile bs=1M count=8096

echo "== Set permission =="
chmod 600 /swapfile

echo "== Format swap =="
mkswap /swapfile

echo "== Aktifkan swap =="
swapon /swapfile

echo "== Simpan permanen =="
grep -q '/swapfile none swap sw 0 0' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab

echo "== Set swappiness =="
sysctl vm.swappiness=10

echo "== DONE! Status: =="
free -h
swapon --show



