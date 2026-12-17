// Reproduce a signed-in combined search with plenty of capacity in both
// three-hour windows. The penalty duration in the policy isn't a live ban.
module.exports = {
  search: {
    'X-Rate-Limit-Rules':'account,ip',
    'X-Rate-Limit-Account':'3:5:30',
    'X-Rate-Limit-Account-State':'1:5:0',
    'X-Rate-Limit-IP':'8:10:30,15:60:60,60:300:120,600:10800:300',
    'X-Rate-Limit-IP-State':'1:10:0,1:60:0,1:300:0,13:10800:0'
  },
  fetch: {
    'X-Rate-Limit-Rules':'account,ip',
    'X-Rate-Limit-Account':'6:4:30',
    'X-Rate-Limit-Account-State':'1:4:0',
    'X-Rate-Limit-IP':'12:4:30,16:12:60,100:300:120,1000:10800:300',
    'X-Rate-Limit-IP-State':'1:4:0,1:12:0,1:300:0,8:10800:0'
  }
};
