import time
import requests
import json
import os

# Configuration
BACKEND_URL = "http://localhost:3000" # Change this to Render URL once deployed
META_ACCESS_TOKEN = "your_meta_access_token_here" # Needed to download the actual PDF from Meta

def print_banner():
    print("="*50)
    print("   AUTOMATED WHATSAPP PRINT KIOSK - ONLINE   ")
    print("="*50)

def download_document(document_id):
    """
    Downloads the document from Meta using the document ID.
    In a production app, the backend should probably generate a secure, temporary 
    pre-signed URL to S3/Supabase instead of having the Kiosk talk to Meta directly,
    but for this MVP, we will fetch it directly.
    """
    print(f"[*] Requesting document metadata for ID: {document_id}")
    if META_ACCESS_TOKEN == "your_meta_access_token_here":
        print("[!] Using MOCK download because META_ACCESS_TOKEN is not set.")
        return "mock_file.pdf"
        
    try:
        # 1. Get the media URL from Meta
        meta_url = f"https://graph.facebook.com/v19.0/{document_id}"
        headers = {"Authorization": f"Bearer {META_ACCESS_TOKEN}"}
        res = requests.get(meta_url, headers=headers)
        if res.status_code == 200:
            media_url = res.json().get('url')
            
            # 2. Download the actual binary file
            file_res = requests.get(media_url, headers=headers)
            if file_res.status_code == 200:
                filename = f"temp_print_{document_id}.pdf"
                with open(filename, 'wb') as f:
                    f.write(file_res.content)
                print(f"[*] Document downloaded successfully: {filename}")
                return filename
        print("[-] Failed to download document from Meta.")
        return None
    except Exception as e:
        print(f"[-] Error downloading document: {e}")
        return None

def execute_print(filename, copies, color):
    """
    Uses CUPS (lp command) on Linux/Raspberry Pi to print the file.
    For Windows, this would need a different command.
    """
    print(f"[*] Preparing to print: {filename}")
    print(f"[*] Settings -> Copies: {copies} | Color: {'Yes' if color else 'No (B&W)'}")
    
    # Example CUPS command: lp -n 2 -o ColorModel=Gray file.pdf
    color_opt = "RGB" if color else "Gray"
    
    if os.name == 'posix': # Linux / Mac
        cmd = f"lp -n {copies} -o ColorModel={color_opt} {filename}"
        print(f"[*] Executing command: {cmd}")
        # os.system(cmd) # Uncomment to actually run the print command
    else:
        print(f"[*] Windows detected. Mocking print command execution for {filename}")
        time.sleep(2) # Simulate printing time
        
    print("[+] Print job sent to printer!")
    
    # Cleanup file after printing
    if filename != "mock_file.pdf" and os.path.exists(filename):
        os.remove(filename)
        print(f"[*] Cleaned up temporary file: {filename}")

def notify_completion(order_id):
    """Tell the backend that the print is done."""
    try:
        res = requests.post(f"{BACKEND_URL}/api/kiosk/complete", json={"orderId": order_id})
        if res.status_code == 200:
            print(f"[+] Backend notified. Job {order_id} marked as completed.")
    except Exception as e:
        print(f"[-] Failed to notify backend: {e}")

def main():
    print_banner()
    
    while True:
        print("\n" + "-"*50)
        pickup_code = input("Enter 4-Digit Pickup Code (or 'q' to quit): ")
        
        if pickup_code.lower() == 'q':
            break
            
        if len(pickup_code) != 4 or not pickup_code.isdigit():
            print("[-] Invalid code format. Must be 4 digits.")
            continue
            
        print(f"[*] Verifying code: {pickup_code}...")
        
        try:
            res = requests.post(f"{BACKEND_URL}/api/kiosk/verify", json={"pickupCode": pickup_code})
            data = res.json()
            
            if data.get('success'):
                job = data['job']
                print(f"[+] Code Verified! Found Order: {job['orderId']}")
                
                # 1. Download Document
                filename = download_document(job['documentId'])
                
                if filename:
                    # 2. Print Document
                    execute_print(filename, job['copies'], job['color'])
                    
                    # 3. Notify Backend
                    notify_completion(job['orderId'])
                else:
                    print("[-] Print job failed due to download error.")
                    
            else:
                print(f"[-] Verification Failed: {data.get('error')}")
                
        except requests.exceptions.ConnectionError:
            print("[-] Error: Could not connect to backend server. Is it running?")
        except Exception as e:
            print(f"[-] Unexpected error: {e}")

if __name__ == "__main__":
    main()
