MANPOWER CRM - QUICK START (Windows 10 / 11)
=============================================

No Docker and no technical setup needed.

1. INSTALL
   - Right-click the ZIP file > "Extract All..." and change the folder to:
         C:\
     This creates the folder C:\ManpowerCRM with ManpowerCRM.exe inside.
     (Do NOT use Desktop, Documents or OneDrive folders.)

2. START
   - Open C:\ManpowerCRM and double-click  ManpowerCRM.exe
   - If Windows shows "Windows protected your PC":
         click "More info" > "Run anyway".
   - If Windows Firewall asks: tick "Private networks" and click "Allow"
     (this lets other office PCs open the CRM).
   - The first start takes about a minute. Your browser opens by itself.
   - KEEP THE BLACK WINDOW OPEN while using the CRM. Close it to stop.

3. FIRST LOGIN
   - Email:    admin@manpower.local
   - Password: admin123
   - Then immediately: Settings > My account > change email and password.
   - Settings > Agency profile: add your logo, name, address, phone, email.

4. OTHER OFFICE PCs
   - On this PC, find its address: Start > Settings > Network & internet >
     (your connection) > Properties > "IPv4 address", e.g. 192.168.1.20
   - On other PCs open:  http://192.168.1.20:8080
   - Ask your IT person to give this PC a fixed IP address.

5. START AUTOMATICALLY
   - Double-click "Start with Windows.bat" once.
     The CRM then starts by itself (minimised) whenever you sign in.

6. BACKUP  (do this every day or week!)
   - Double-click "Backup.bat". A new folder appears in "backups".
   - Copy that folder to a USB drive or Google Drive / OneDrive.

7. RESTORE A BACKUP
   - Close the Manpower CRM window.
   - Drag a folder from "backups" onto "Restore.bat", type YES, press Enter.

8. MOVE TO A NEW PC
   - Close Manpower CRM, copy the whole C:\ManpowerCRM folder to the new PC,
     and start ManpowerCRM.exe there. All data is in the "data" folder.

9. UPDATE TO A NEW VERSION
   - Close the Manpower CRM window.
   - Double-click "Install-ManpowerCRM.bat" in C:\ManpowerCRM.
     It downloads the newest version and keeps all your data and backups.

TROUBLESHOOTING
   - "port 8080 is already in use": the CRM is already running; open
     http://localhost:8080 in your browser.
   - Window closes or shows an error at start: read the message; database
     details are in data\postgres.log. Send that file to your developer.
   - Data lives in C:\ManpowerCRM\data  - never delete this folder.
